#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#define UNICODE
#include <windows.h>
#include <shellapi.h>
#include <wrl.h>
#include <WebView2.h>
#include <algorithm>
#include <memory>
#include <string>

using Microsoft::WRL::Callback;
using Microsoft::WRL::ComPtr;

namespace {
constexpr wchar_t window_class[] = L"CyrusDesktopWindow";
using Ready = void (__stdcall *)(DWORD, void *);

struct Session {
    HWND window = nullptr;
    ComPtr<ICoreWebView2Controller> controller;
    std::wstring origin;
    Ready ready;
    void *context;
    HRESULT error = S_OK;

    void resize() const {
        if (!controller) return;
        RECT area{};
        GetClientRect(window, &area);
        controller->put_Bounds(area);
    }

    HRESULT fail(HRESULT result) {
        error = FAILED(result) ? result : E_FAIL;
        DestroyWindow(window);
        return S_OK;
    }

    bool is_local(const std::wstring &url) const {
        return url == origin || url.compare(0, origin.size() + 1, origin + L"/") == 0;
    }
};

LRESULT CALLBACK window_proc(HWND window, UINT message, WPARAM wparam, LPARAM lparam) {
    if (message == WM_NCCREATE) {
        const auto *created = reinterpret_cast<const CREATESTRUCTW *>(lparam);
        SetWindowLongPtrW(window, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(created->lpCreateParams));
    }
    auto *session = reinterpret_cast<Session *>(GetWindowLongPtrW(window, GWLP_USERDATA));
    switch (message) {
        case WM_GETMINMAXINFO: {
            const auto scale = GetDpiForWindow(window);
            auto *limits = reinterpret_cast<MINMAXINFO *>(lparam);
            limits->ptMinTrackSize = {MulDiv(430, scale, 96), MulDiv(520, scale, 96)};
            return 0;
        }
        case WM_DPICHANGED: {
            const auto *rect = reinterpret_cast<const RECT *>(lparam);
            SetWindowPos(window, nullptr, rect->left, rect->top, rect->right - rect->left,
                rect->bottom - rect->top, SWP_NOZORDER | SWP_NOACTIVATE);
            return 0;
        }
        case WM_SIZE:
            if (session) session->resize();
            return 0;
        case WM_MOVE:
            if (session && session->controller) session->controller->NotifyParentWindowPositionChanged();
            return 0;
        case WM_SETFOCUS:
            if (session && session->controller)
                session->controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
            return 0;
        case WM_TIMER:
            if (session && !session->controller)
                session->fail(HRESULT_FROM_WIN32(ERROR_TIMEOUT));
            return 0;
        case WM_DESTROY:
            if (session && session->controller) {
                session->controller->Close();
                session->controller.Reset();
            }
            PostQuitMessage(0);
            return 0;
    }
    return DefWindowProcW(window, message, wparam, lparam);
}

HRESULT connect_webview(const std::shared_ptr<Session> &session, ICoreWebView2Controller *controller) {
    session->controller = controller;
    ComPtr<ICoreWebView2> webview;
    auto result = controller->get_CoreWebView2(&webview);
    if (FAILED(result)) return session->fail(result);
    ComPtr<ICoreWebView2Settings> settings;
    if (SUCCEEDED(webview->get_Settings(&settings))) {
        settings->put_IsStatusBarEnabled(FALSE);
        settings->put_AreDevToolsEnabled(FALSE);
    }
    std::weak_ptr<Session> weak = session;
    EventRegistrationToken navigation{};
    result = webview->add_NavigationStarting(Callback<ICoreWebView2NavigationStartingEventHandler>(
        [weak](ICoreWebView2 *, ICoreWebView2NavigationStartingEventArgs *args) -> HRESULT {
            auto state = weak.lock();
            LPWSTR uri = nullptr;
            args->get_Uri(&uri);
            if (!state || !uri || !state->is_local(uri)) args->put_Cancel(TRUE);
            CoTaskMemFree(uri);
            return S_OK;
        }).Get(), &navigation);
    if (FAILED(result)) return session->fail(result);

    EventRegistrationToken external_link{};
    result = webview->add_NewWindowRequested(Callback<ICoreWebView2NewWindowRequestedEventHandler>(
        [weak](ICoreWebView2 *, ICoreWebView2NewWindowRequestedEventArgs *args) -> HRESULT {
            args->put_Handled(TRUE);
            auto state = weak.lock();
            BOOL clicked = FALSE;
            args->get_IsUserInitiated(&clicked);
            if (!state || !clicked) return S_OK;
            LPWSTR uri = nullptr;
            if (SUCCEEDED(args->get_Uri(&uri)) && uri) {
                std::wstring url(uri);
                if (url.rfind(L"https://", 0) == 0 || url.rfind(L"http://", 0) == 0) {
                    ShellExecuteW(state->window, L"open", uri, nullptr, nullptr, SW_SHOWNORMAL);
                }
            }
            CoTaskMemFree(uri);
            return S_OK;
        }).Get(), &external_link);
    if (FAILED(result)) return session->fail(result);

    session->resize();
    result = webview->Navigate(session->origin.c_str());
    if (FAILED(result)) return session->fail(result);
    KillTimer(session->window, 1);
    session->ready(GetCurrentThreadId(), session->context);
    ShowWindow(session->window, SW_SHOWNORMAL);
    UpdateWindow(session->window);
    return S_OK;
}

HRESULT open_window(const wchar_t *origin, const wchar_t *profile, Ready ready, void *context) {
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    const auto instance = GetModuleHandleW(nullptr);
    WNDCLASSEXW type{};
    type.cbSize = sizeof(type);
    type.hInstance = instance;
    type.lpfnWndProc = window_proc;
    type.lpszClassName = window_class;
    type.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    type.hIcon = LoadIconW(nullptr, IDI_APPLICATION);
    type.hbrBackground = reinterpret_cast<HBRUSH>(COLOR_WINDOW + 1);
    if (!RegisterClassExW(&type)) return HRESULT_FROM_WIN32(GetLastError());

    auto session = std::make_shared<Session>();
    session->origin = origin;
    session->ready = ready;
    session->context = context;
    RECT work_area{};
    SystemParametersInfoW(SPI_GETWORKAREA, 0, &work_area, 0);
    const UINT dpi = GetDpiForSystem();
    const int width = std::min<int>(MulDiv(1190, dpi, 96), work_area.right - work_area.left);
    const int height = std::min<int>(MulDiv(800, dpi, 96), work_area.bottom - work_area.top);
    session->window = CreateWindowExW(0, window_class, L"Cyrus", WS_OVERLAPPEDWINDOW,
        CW_USEDEFAULT, CW_USEDEFAULT, width, height, nullptr, nullptr, instance, session.get());
    if (!session->window) return HRESULT_FROM_WIN32(GetLastError());
    SetTimer(session->window, 1, 15000, nullptr);

    std::weak_ptr<Session> weak = session;
    auto result = CreateCoreWebView2EnvironmentWithOptions(nullptr, profile, nullptr,
        Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>(
            [weak](HRESULT code, ICoreWebView2Environment *environment) -> HRESULT {
                auto state = weak.lock();
                if (!state || !IsWindow(state->window)) return S_OK;
                if (FAILED(code) || !environment) return state->fail(code);
                const auto started = environment->CreateCoreWebView2Controller(state->window,
                    Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
                        [weak](HRESULT status, ICoreWebView2Controller *controller) -> HRESULT {
                            auto current = weak.lock();
                            if (!current || !IsWindow(current->window)) return S_OK;
                            if (FAILED(status) || !controller) return current->fail(status);
                            return connect_webview(current, controller);
                        }).Get());
                return FAILED(started) ? state->fail(started) : S_OK;
            }).Get());
    if (FAILED(result)) {
        DestroyWindow(session->window);
        return result;
    }
    MSG message{};
    BOOL received;
    while ((received = GetMessageW(&message, nullptr, 0, 0)) > 0) {
        TranslateMessage(&message);
        DispatchMessageW(&message);
    }
    const HRESULT outcome = received == -1 ? HRESULT_FROM_WIN32(GetLastError()) : session->error;
    if (IsWindow(session->window)) DestroyWindow(session->window);
    return outcome;
}
}

extern "C" HRESULT cyrus_desktop(const wchar_t *origin, const wchar_t *profile, Ready ready, void *context) {
    const auto result = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    if (FAILED(result)) return result;
    const auto outcome = open_window(origin, profile, ready, context);
    CoUninitialize();
    return outcome;
}
