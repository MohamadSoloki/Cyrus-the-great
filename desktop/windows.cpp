#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#define UNICODE
#include <windows.h>
#include <shellapi.h>
#include <dwmapi.h>
#include <wrl.h>
#include <WebView2.h>
#include <algorithm>
#include <cwchar>
#include <memory>
#include <string>

using Microsoft::WRL::Callback;
using Microsoft::WRL::ComPtr;

namespace {
constexpr wchar_t window_class[] = L"CyrusDesktopWindow";
constexpr UINT_PTR startup_timer = 1;
constexpr UINT_PTR retry_timer = 2;
constexpr UINT_PTR share_timer = 3;
constexpr UINT share_search_limit = 800;  // 150 ms ticks: look for two minutes while the picker may be open
constexpr int retry_button_id = 100;
constexpr UINT tray_message = WM_APP + 1;
constexpr UINT tray_icon_id = 1;
constexpr wchar_t titlebar_prefix[] = L"cyrus-titlebar:";
constexpr UINT menu_open = 200;
constexpr UINT menu_quit = 201;
UINT taskbar_created = 0;
using DesktopEvent = void (__stdcall *)(DWORD, BOOL, void *);

struct Session {
    HWND window = nullptr;
    HWND notice = nullptr;
    HWND retry_button = nullptr;
    ComPtr<ICoreWebView2Controller> controller;
    ComPtr<ICoreWebView2> webview;
    std::wstring origin;
    DesktopEvent event;
    void *context;
    HRESULT error = S_OK;
    bool waiting = false;
    bool retried = false;
    UINT share_ticks = 0;
    bool interactive = false;
    NOTIFYICONDATAW tray{};
    bool tray_visible = false;
    bool tray_tip_shown = false;
    bool quitting = false;

    void add_tray() {
        tray = {};
        tray.cbSize = sizeof(tray);
        tray.hWnd = window;
        tray.uID = tray_icon_id;
        tray.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP;
        tray.uCallbackMessage = tray_message;
        tray.hIcon = static_cast<HICON>(LoadImageW(GetModuleHandleW(nullptr), MAKEINTRESOURCEW(1), IMAGE_ICON,
            GetSystemMetrics(SM_CXSMICON), GetSystemMetrics(SM_CYSMICON), LR_DEFAULTCOLOR));
        if (!tray.hIcon) tray.hIcon = LoadIconW(nullptr, IDI_APPLICATION);
        wcscpy_s(tray.szTip, L"Cyrus");
        tray_visible = Shell_NotifyIconW(NIM_ADD, &tray) != FALSE;
    }

    void remove_tray() {
        if (tray_visible) Shell_NotifyIconW(NIM_DELETE, &tray);
        tray_visible = false;
    }

    // The page sends its background color so the title bar looks like part of the app.
    // These DWM settings need Windows 11 (the dark mode flag also works on Windows 10); older builds ignore them.
    void set_titlebar(COLORREF background, bool dark) const {
        const BOOL immersive = dark;
        const COLORREF text = dark ? RGB(0xdc, 0xde, 0xe1) : RGB(0x1b, 0x1c, 0x1f);
        DwmSetWindowAttribute(window, 20, &immersive, sizeof(immersive));
        DwmSetWindowAttribute(window, 35, &background, sizeof(background));
        DwmSetWindowAttribute(window, 36, &text, sizeof(text));
    }

    void restore() const {
        ShowWindow(window, IsIconic(window) ? SW_RESTORE : SW_SHOW);
        SetForegroundWindow(window);
    }

    // Closing the window keeps Cyrus (and any voice call) running; Quit in the tray menu exits.
    void hide_to_tray() {
        ShowWindow(window, SW_HIDE);
        if (tray_tip_shown) return;
        tray_tip_shown = true;
        NOTIFYICONDATAW tip = tray;
        tip.uFlags = NIF_INFO;
        tip.dwInfoFlags = NIIF_INFO;
        wcscpy_s(tip.szInfoTitle, L"Cyrus is still running");
        wcscpy_s(tip.szInfo, L"Voice calls continue in the background. Use the tray icon to open or quit Cyrus.");
        Shell_NotifyIconW(NIM_MODIFY, &tip);
    }

    void show_menu() {
        HMENU menu = CreatePopupMenu();
        if (!menu) return;
        AppendMenuW(menu, MF_STRING, menu_open, L"Open Cyrus");
        AppendMenuW(menu, MF_SEPARATOR, 0, nullptr);
        AppendMenuW(menu, MF_STRING, menu_quit, L"Quit Cyrus");
        POINT at{};
        GetCursorPos(&at);
        SetForegroundWindow(window);
        const UINT choice = static_cast<UINT>(TrackPopupMenu(menu, TPM_RETURNCMD | TPM_RIGHTBUTTON, at.x, at.y, 0, window, nullptr));
        PostMessageW(window, WM_NULL, 0, 0);
        DestroyMenu(menu);
        if (choice == menu_open) {
            restore();
        } else if (choice == menu_quit) {
            quitting = true;
            DestroyWindow(window);
        }
    }

    void resize() const {
        RECT area{};
        GetClientRect(window, &area);
        const int center = (area.bottom - area.top) / 2;
        if (notice) MoveWindow(notice, 20, center - 48, std::max<int>(0, area.right - 40), 46, TRUE);
        if (retry_button) MoveWindow(retry_button, (area.right - 112) / 2, center + 10, 112, 32, TRUE);
        if (controller) controller->put_Bounds(area);
    }

    HRESULT fail(HRESULT result) {
        error = FAILED(result) ? result : E_FAIL;
        DestroyWindow(window);
        return S_OK;
    }

    // WebView2 has no setting for Chromium's "is sharing your screen" bar, so find its small top-level window
    // (owned by the browser process, titled with our address) and hide it. Cyrus has its own Stop sharing button.
    bool hide_share_bar() const {
        UINT32 browser = 0;
        if (!webview || FAILED(webview->get_BrowserProcessId(&browser))) return false;
        struct Search { DWORD browser; std::wstring host; bool hidden; } search{browser, origin.substr(origin.find(L"://") + 3), false};
        EnumWindows([](HWND other, LPARAM context) -> BOOL {
            auto *found = reinterpret_cast<Search *>(context);
            DWORD owner = 0;
            GetWindowThreadProcessId(other, &owner);
            RECT box{};
            wchar_t title[256]{};
            if (owner != found->browser || !IsWindowVisible(other) || !GetWindowRect(other, &box) ||
                box.bottom - box.top > 240 || !GetWindowTextW(other, title, 256) || !wcsstr(title, found->host.c_str())) {
                return TRUE;
            }
            ShowWindow(other, SW_HIDE);
            found->hidden = true;
            return TRUE;
        }, reinterpret_cast<LPARAM>(&search));
        return search.hidden;
    }

    bool is_local(const std::wstring &url) const {
        return url == origin || url.compare(0, origin.size() + 1, origin + L"/") == 0;
    }

    void show_problem(const wchar_t *message) {
        KillTimer(window, startup_timer);
        KillTimer(window, retry_timer);
        waiting = false;
        SetWindowTextW(notice, message);
        ShowWindow(notice, SW_SHOW);
        ShowWindow(retry_button, SW_SHOW);
        SetFocus(retry_button);
    }

    void load() {
        waiting = true;
        SetWindowTextW(notice, L"Opening Cyrus…");
        ShowWindow(notice, SW_SHOW);
        ShowWindow(retry_button, SW_HIDE);
        SetTimer(window, startup_timer, 12000, nullptr);
        if (FAILED(webview->Navigate((origin + L"/").c_str()))) {
            show_problem(L"Cyrus could not open the conversation window.");
        }
    }

    void show_workspace() {
        if (!waiting) return;
        KillTimer(window, startup_timer);
        KillTimer(window, retry_timer);
        resize();
        if (FAILED(controller->put_IsVisible(TRUE))) {
            show_problem(L"Cyrus could not display its conversation window.");
            return;
        }
        waiting = false;
        ShowWindow(notice, SW_HIDE);
        ShowWindow(retry_button, SW_HIDE);
        if (!interactive) {
            interactive = true;
            event(GetCurrentThreadId(), TRUE, context);
        }
        controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
    }
};

LRESULT CALLBACK window_proc(HWND window, UINT message, WPARAM wparam, LPARAM lparam) {
    if (message == WM_NCCREATE) {
        const auto *created = reinterpret_cast<const CREATESTRUCTW *>(lparam);
        SetWindowLongPtrW(window, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(created->lpCreateParams));
    }
    auto *session = reinterpret_cast<Session *>(GetWindowLongPtrW(window, GWLP_USERDATA));
    if (session && message == tray_message) {
        switch (LOWORD(lparam)) {
            case WM_LBUTTONUP:
            case WM_LBUTTONDBLCLK:
                session->restore();
                break;
            case WM_RBUTTONUP:
            case WM_CONTEXTMENU:
                session->show_menu();
                break;
        }
        return 0;
    }
    if (session && taskbar_created && message == taskbar_created) {
        session->tray_visible = false;
        session->add_tray();
        return 0;
    }
    switch (message) {
        case WM_CLOSE:
            if (session && session->interactive && !session->quitting && session->tray_visible) {
                session->hide_to_tray();
                return 0;
            }
            break;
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
            if (session && session->controller && session->interactive)
                session->controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
            return 0;
        case WM_TIMER:
            if (!session) return 0;
            if (wparam == retry_timer) {
                KillTimer(window, retry_timer);
                session->load();
            } else if (wparam == share_timer) {
                if (session->hide_share_bar() || ++session->share_ticks > share_search_limit) KillTimer(window, share_timer);
            } else if (wparam == startup_timer) {
                if (!session->controller) session->fail(HRESULT_FROM_WIN32(ERROR_TIMEOUT));
                else session->show_problem(L"Cyrus is taking too long to open. Try again.");
            }
            return 0;
        case WM_COMMAND:
            if (session && LOWORD(wparam) == retry_button_id && session->webview) {
                session->retried = false;
                session->load();
                return 0;
            }
            break;
        case WM_DESTROY:
            if (session) session->remove_tray();
            KillTimer(window, startup_timer);
            KillTimer(window, retry_timer);
            if (session && session->controller) {
                session->controller->Close();
                session->controller.Reset();
            }
            if (session) session->webview.Reset();
            PostQuitMessage(0);
            return 0;
    }
    return DefWindowProcW(window, message, wparam, lparam);
}

HRESULT connect_webview(const std::shared_ptr<Session> &session, ICoreWebView2Controller *controller) {
    session->controller = controller;
    auto result = controller->put_IsVisible(FALSE);
    if (FAILED(result)) return session->fail(result);
    result = controller->get_CoreWebView2(&session->webview);
    if (FAILED(result)) return session->fail(result);
    auto *webview = session->webview.Get();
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

    // Allow the microphone and camera only for Cyrus itself; deny every permission request from anything else.
    EventRegistrationToken permission{};
    result = webview->add_PermissionRequested(Callback<ICoreWebView2PermissionRequestedEventHandler>(
        [weak](ICoreWebView2 *, ICoreWebView2PermissionRequestedEventArgs *args) -> HRESULT {
            auto state = weak.lock();
            LPWSTR uri = nullptr;
            args->get_Uri(&uri);
            const bool local = state && uri && state->is_local(uri);
            CoTaskMemFree(uri);
            COREWEBVIEW2_PERMISSION_KIND kind = COREWEBVIEW2_PERMISSION_KIND_UNKNOWN_PERMISSION;
            args->get_PermissionKind(&kind);
            if (!local) {
                args->put_State(COREWEBVIEW2_PERMISSION_STATE_DENY);
            } else if (kind == COREWEBVIEW2_PERMISSION_KIND_MICROPHONE || kind == COREWEBVIEW2_PERMISSION_KIND_CAMERA ||
                       kind == COREWEBVIEW2_PERMISSION_KIND_NOTIFICATIONS) {
                args->put_State(COREWEBVIEW2_PERMISSION_STATE_ALLOW);
            }
            return S_OK;
        }).Get(), &permission);
    if (FAILED(result)) return session->fail(result);

    EventRegistrationToken completed{};
    result = webview->add_NavigationCompleted(Callback<ICoreWebView2NavigationCompletedEventHandler>(
        [weak](ICoreWebView2 *, ICoreWebView2NavigationCompletedEventArgs *args) -> HRESULT {
            auto state = weak.lock();
            if (!state || !state->waiting) return S_OK;
            BOOL success = FALSE;
            if (SUCCEEDED(args->get_IsSuccess(&success)) && success) return S_OK;
            if (!state->retried) {
                state->retried = true;
                SetTimer(state->window, retry_timer, 350, nullptr);
            } else {
                state->show_problem(L"Cyrus could not load its local interface. Try again.");
            }
            return S_OK;
        }).Get(), &completed);
    if (FAILED(result)) return session->fail(result);

    EventRegistrationToken rendered{};
    result = webview->add_WebMessageReceived(Callback<ICoreWebView2WebMessageReceivedEventHandler>(
        [weak](ICoreWebView2 *, ICoreWebView2WebMessageReceivedEventArgs *args) -> HRESULT {
            auto state = weak.lock();
            if (!state) return S_OK;
            LPWSTR from = nullptr;
            LPWSTR message = nullptr;
            if (SUCCEEDED(args->get_Source(&from)) && from && state->is_local(from) &&
                SUCCEEDED(args->TryGetWebMessageAsString(&message)) && message) {
                const std::wstring text(message);
                const size_t prefix = wcslen(titlebar_prefix);
                if (text.compare(0, prefix, titlebar_prefix) == 0 && text.size() == prefix + 8) {
                    // "cyrus-titlebar:RRGGBB:D" with D = 1 for a dark color.
                    const auto rgb = static_cast<unsigned long>(wcstoul(text.substr(prefix, 6).c_str(), nullptr, 16));
                    state->set_titlebar(RGB((rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255), text[prefix + 7] == L'1');
                } else if (state->waiting && text == L"cyrus-ready") {
                    state->show_workspace();
                }
            }
            CoTaskMemFree(message);
            CoTaskMemFree(from);
            return S_OK;
        }).Get(), &rendered);
    if (FAILED(result)) return session->fail(result);

    EventRegistrationToken process_failed{};
    result = webview->add_ProcessFailed(Callback<ICoreWebView2ProcessFailedEventHandler>(
        [weak](ICoreWebView2 *, ICoreWebView2ProcessFailedEventArgs *args) -> HRESULT {
            auto state = weak.lock();
            if (!state) return S_OK;
            COREWEBVIEW2_PROCESS_FAILED_KIND kind{};
            if (SUCCEEDED(args->get_ProcessFailedKind(&kind))) {
                if (kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED) {
                    return state->fail(HRESULT_FROM_WIN32(ERROR_PROCESS_ABORTED));
                }
                if (kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED ||
                    kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE) {
                    state->controller->put_IsVisible(FALSE);
                    state->show_problem(L"Cyrus lost its connection to the display engine. Try again.");
                }
            }
            return S_OK;
        }).Get(), &process_failed);
    if (FAILED(result)) return session->fail(result);

    // Needs a newer WebView2 runtime; without it the sharing bar simply stays.
    ComPtr<ICoreWebView2_27> sharing;
    EventRegistrationToken capture{};
    if (SUCCEEDED(session->webview.As(&sharing))) {
        sharing->add_ScreenCaptureStarting(Callback<ICoreWebView2ScreenCaptureStartingEventHandler>(
            [weak](ICoreWebView2 *, ICoreWebView2ScreenCaptureStartingEventArgs *) -> HRESULT {
                auto state = weak.lock();
                if (state && IsWindow(state->window)) {
                    state->share_ticks = 0;
                    SetTimer(state->window, share_timer, 150, nullptr);
                }
                return S_OK;
            }).Get(), &capture);
    }

    session->resize();
    session->event(GetCurrentThreadId(), FALSE, session->context);
    session->load();
    return S_OK;
}

HRESULT open_window(const wchar_t *origin, const wchar_t *profile, DesktopEvent event, void *context) {
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    const auto instance = GetModuleHandleW(nullptr);
    WNDCLASSEXW type{};
    type.cbSize = sizeof(type);
    type.hInstance = instance;
    type.lpfnWndProc = window_proc;
    type.lpszClassName = window_class;
    type.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    type.hIcon = LoadIconW(instance, MAKEINTRESOURCEW(1));
    if (!type.hIcon) type.hIcon = LoadIconW(nullptr, IDI_APPLICATION);
    type.hIconSm = type.hIcon;
    taskbar_created = RegisterWindowMessageW(L"TaskbarCreated");
    type.hbrBackground = reinterpret_cast<HBRUSH>(COLOR_WINDOW + 1);
    if (!RegisterClassExW(&type)) return HRESULT_FROM_WIN32(GetLastError());

    auto session = std::make_shared<Session>();
    session->origin = origin;
    session->event = event;
    session->context = context;
    RECT work_area{};
    SystemParametersInfoW(SPI_GETWORKAREA, 0, &work_area, 0);
    const UINT dpi = GetDpiForSystem();
    const int width = std::min<int>(MulDiv(1190, dpi, 96), work_area.right - work_area.left);
    const int height = std::min<int>(MulDiv(800, dpi, 96), work_area.bottom - work_area.top);
    session->window = CreateWindowExW(0, window_class, L"Cyrus", WS_OVERLAPPEDWINDOW,
        CW_USEDEFAULT, CW_USEDEFAULT, width, height, nullptr, nullptr, instance, session.get());
    if (!session->window) return HRESULT_FROM_WIN32(GetLastError());
    session->notice = CreateWindowExW(0, L"STATIC", L"Opening Cyrus…", WS_CHILD | WS_VISIBLE | SS_CENTER,
        0, 0, 0, 0, session->window, nullptr, instance, nullptr);
    session->retry_button = CreateWindowExW(0, L"BUTTON", L"Try again", WS_CHILD | WS_TABSTOP | BS_PUSHBUTTON,
        0, 0, 0, 0, session->window, reinterpret_cast<HMENU>(retry_button_id), instance, nullptr);
    if (!session->notice || !session->retry_button) {
        const auto error = HRESULT_FROM_WIN32(GetLastError());
        DestroyWindow(session->window);
        return error;
    }
    const auto font = reinterpret_cast<WPARAM>(GetStockObject(DEFAULT_GUI_FONT));
    SendMessageW(session->notice, WM_SETFONT, font, TRUE);
    SendMessageW(session->retry_button, WM_SETFONT, font, TRUE);
    SetTimer(session->window, startup_timer, 15000, nullptr);
    session->add_tray();
    ShowWindow(session->window, SW_SHOWNORMAL);
    UpdateWindow(session->window);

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

// A second launch shows the window that is already running instead of failing to take its port.
extern "C" BOOL cyrus_focus_existing() {
    const HWND other = FindWindowW(window_class, nullptr);
    if (!other) return FALSE;
    ShowWindow(other, IsIconic(other) ? SW_RESTORE : SW_SHOW);
    SetForegroundWindow(other);
    return TRUE;
}

extern "C" HRESULT cyrus_desktop(const wchar_t *origin, const wchar_t *profile, DesktopEvent event, void *context) {
    const auto result = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    if (FAILED(result)) return result;
    const auto outcome = open_window(origin, profile, event, context);
    CoUninitialize();
    return outcome;
}
