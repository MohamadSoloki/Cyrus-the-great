package app.cyrus.chat;

import android.Manifest;
import android.app.Activity;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.database.Cursor;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.ContactsContract;
import android.text.InputType;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.webkit.CookieManager;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.PopupMenu;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import javax.net.ssl.HttpsURLConnection;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    private static final int PAPER = Color.rgb(29, 30, 34);
    private static final int SURFACE = Color.rgb(42, 44, 49);
    private static final int TEXT = Color.rgb(220, 222, 225);
    private static final int MUTED = Color.rgb(182, 186, 193);
    private static final int MINT = Color.rgb(170, 180, 255);
    private static final int ERROR = Color.rgb(255, 169, 155);
    private static final int MEDIA_PERMISSIONS = 1;
    private static final int PICK_IMAGE = 2;
    private static final int CONTACTS = 3;
    private static final int LOCATION = 4;
    private static final int MAX_CONTACTS = 5000;

    private final ExecutorService network = Executors.newSingleThreadExecutor();
    private SharedPreferences preferences;
    private FrameLayout root;
    private WebView web;
    private String origin;
    private int connectionAttempt;
    private PermissionRequest pendingMedia;
    private ValueCallback<Uri[]> pendingImage;
    private GeolocationPermissions.Callback pendingLocation;
    private String pendingLocationOrigin;
    private View fullscreen;
    private WebChromeClient.CustomViewCallback fullscreenCallback;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        preferences = getSharedPreferences("cyrus", MODE_PRIVATE);
        root = new FrameLayout(this);
        root.setBackgroundColor(PAPER);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((view, insets) -> {
                android.graphics.Insets safe = insets.getInsets(
                    WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
                return insets;
            });
        }
        setContentView(root);
        origin = ServerAddress.fromInput(preferences.getString("origin", ""));
        showConnect(origin, null);
        if (origin != null) {
            verifyAndOpen(origin, statusText(), null);
        }
    }

    private TextView statusText() {
        return root.findViewWithTag("connection-status");
    }

    private void showConnect(String current, String message) {
        connectionAttempt++;
        closeWeb();
        root.removeAllViews();
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        root.addView(scroll, new FrameLayout.LayoutParams(-1, -1));
        FrameLayout center = new FrameLayout(this);
        scroll.addView(center, new ScrollView.LayoutParams(-1, -2));
        LinearLayout form = column();
        form.setPadding(dp(24), dp(28), dp(24), dp(28));
        int width = Math.min(getResources().getDisplayMetrics().widthPixels, dp(440));
        center.addView(form, new FrameLayout.LayoutParams(width, -2, Gravity.CENTER));

        ImageView mark = new ImageView(this);
        mark.setImageResource(R.drawable.cyrus);
        form.addView(mark, new LinearLayout.LayoutParams(dp(54), dp(54)));

        TextView title = label("Connect to Cyrus", 30, TEXT);
        title.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        add(form, title, 18);
        add(form, label("Enter the HTTPS address of your Cyrus server to open your communities and messages.", 16, MUTED), 8);

        EditText address = new EditText(this);
        address.setId(View.generateViewId());
        TextView addressLabel = label("Server address", 14, TEXT);
        addressLabel.setLabelFor(address.getId());
        add(form, addressLabel, 24);
        address.setSingleLine(true);
        address.setTextColor(TEXT);
        address.setHintTextColor(MUTED);
        address.setTextSize(16);
        address.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        address.setImeOptions(EditorInfo.IME_ACTION_GO);
        address.setHint("https://chat.example.org");
        address.setText(current);
        address.setMinHeight(dp(52));
        address.setPadding(dp(14), dp(10), dp(14), dp(10));
        GradientDrawable addressBackground = rounded(SURFACE, 12);
        addressBackground.setStroke(dp(1), Color.rgb(84, 86, 94));
        address.setBackground(addressBackground);
        add(form, address, 6);

        Button connect = new Button(this);
        connect.setText("Connect");
        connect.setAllCaps(false);
        connect.setTextSize(16);
        connect.setTextColor(PAPER);
        connect.setMinHeight(dp(48));
        connect.setBackground(new RippleDrawable(ColorStateList.valueOf(0x26000000), rounded(MINT, 12), null));
        add(form, connect, 14);

        TextView status = label(message, 14, ERROR);
        status.setTag("connection-status");
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        add(form, status, 12);

        View.OnClickListener submit = view -> {
            String next = ServerAddress.fromInput(address.getText().toString());
            if (next == null) {
                status.setTextColor(ERROR);
                status.setText("Enter a valid HTTPS server address.");
                return;
            }
            InputMethodManager keyboard = getSystemService(InputMethodManager.class);
            keyboard.hideSoftInputFromWindow(address.getWindowToken(), 0);
            verifyAndOpen(next, status, connect);
        };
        connect.setOnClickListener(submit);
        address.setOnEditorActionListener((view, action, event) -> {
            if (action != EditorInfo.IME_ACTION_GO || !connect.isEnabled()) return false;
            submit.onClick(view);
            return true;
        });
        form.setFocusableInTouchMode(true);
        form.requestFocus();
    }

    private void verifyAndOpen(String next, TextView status, Button connect) {
        int attempt = ++connectionAttempt;
        if (connect != null) connect.setEnabled(false);
        status.setTextColor(MUTED);
        status.setText("Connecting…");
        network.execute(() -> {
            boolean available = isCyrusServer(next);
            runOnUiThread(() -> {
                if (attempt != connectionAttempt || isFinishing() || isDestroyed()) return;
                if (connect != null) connect.setEnabled(true);
                if (!available) {
                    status.setTextColor(ERROR);
                    status.setText("Could not reach Cyrus. Check the server address and try again.");
                    return;
                }
                origin = next;
                preferences.edit().putString("origin", next).apply();
                showWorkspace();
            });
        });
    }

    private static boolean isCyrusServer(String origin) {
        HttpsURLConnection connection = null;
        try {
            connection = (HttpsURLConnection) new URL(origin + "/health").openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(6000);
            connection.setReadTimeout(6000);
            connection.setRequestProperty("Accept", "application/json");
            if (connection.getResponseCode() != 200) return false;

            try (InputStream input = connection.getInputStream()) {
                byte[] buffer = new byte[512];
                ByteArrayOutputStream health = new ByteArrayOutputStream();
                int count;
                while ((count = input.read(buffer)) != -1) {
                    if (health.size() + count > 2048) return false;
                    health.write(buffer, 0, count);
                }
                JSONObject result = new JSONObject(new String(health.toByteArray(), StandardCharsets.UTF_8));
                return "ok".equals(result.optString("status"))
                    && result.optString("version").matches("[0-9]+\\.[0-9]+\\.[0-9]+(?:[-+][0-9A-Za-z.+-]+)?");
            }
        } catch (IOException | JSONException exception) {
            return false;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private void showWorkspace() {
        root.removeAllViews();
        LinearLayout workspace = column();
        root.addView(workspace, new FrameLayout.LayoutParams(-1, -1));
        LinearLayout bar = new LinearLayout(this);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setPadding(dp(12), 0, dp(4), 0);
        bar.setBackgroundColor(PAPER);
        workspace.addView(bar, new LinearLayout.LayoutParams(-1, dp(48)));
        ImageView mark = new ImageView(this);
        mark.setImageResource(R.drawable.cyrus);
        bar.addView(mark, new LinearLayout.LayoutParams(dp(25), dp(25)));

        TextView server = label(origin.substring("https://".length()), 14, MUTED);
        server.setPadding(dp(8), 0, dp(8), 0);
        server.setSingleLine(true);
        server.setEllipsize(TextUtils.TruncateAt.END);
        bar.addView(server, new LinearLayout.LayoutParams(0, -2, 1));

        Button options = new Button(this, null, android.R.attr.borderlessButtonStyle);
        options.setText("⋮");
        options.setTextColor(TEXT);
        options.setTextSize(24);
        options.setContentDescription("Server options");
        options.setPadding(0, 0, 0, 0);
        bar.addView(options, new LinearLayout.LayoutParams(dp(48), -1));
        options.setOnClickListener(view -> {
            PopupMenu menu = new PopupMenu(this, options);
            menu.getMenu().add(0, 1, 0, "Reload");
            menu.getMenu().add(0, 2, 1, "Change server");
            menu.setOnMenuItemClickListener(item -> {
                if (item.getItemId() == 1) web.reload();
                else showConnect(origin, null);
                return true;
            });
            menu.show();
        });

        web = new WebView(this);
        web.setBackgroundColor(PAPER);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setSupportZoom(true);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        web.setWebViewClient(new WorkspaceNavigation());
        web.setWebChromeClient(new WorkspaceChrome());
        web.addJavascriptInterface(new ContactsBridge(), "CyrusAndroid");
        web.setDownloadListener((url, agent, disposition, mime, length) -> saveAttachment(url, disposition));
        workspace.addView(web, new LinearLayout.LayoutParams(-1, 0, 1));
        web.loadUrl(origin + "/");
    }

    private void saveAttachment(String url, String disposition) {
        if (!isWorkspaceOpen() || !ServerAddress.matches(origin, url)) return;
        Uri uri = Uri.parse(url);
        String path = uri.getPath();
        if (path == null || !path.matches("/api/rooms/[0-9]+/messages/[0-9]+/file")
                || uri.getQuery() != null) return;
        String cookies = CookieManager.getInstance().getCookie(url);
        if (cookies == null || cookies.isEmpty()) return;
        String name = URLUtil.guessFileName(url, disposition, null).replaceAll("[/\\\\\\p{Cntrl}]", "_");
        DownloadManager.Request request = new DownloadManager.Request(uri)
            .addRequestHeader("Cookie", cookies)
            .setTitle(name)
            .setMimeType("application/octet-stream")
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
            }
            getSystemService(DownloadManager.class).enqueue(request);
        } catch (IllegalArgumentException | IllegalStateException | SecurityException exception) {
            Toast.makeText(this, "Could not start the download.", Toast.LENGTH_SHORT).show();
        }
    }

    private final class WorkspaceNavigation extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (view != web) return true;
            String url = request.getUrl().toString();
            if (ServerAddress.matches(origin, url)) return false;
            if (request.isForMainFrame() && request.hasGesture() && ServerAddress.isBrowserLink(url)) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, request.getUrl()).addCategory(Intent.CATEGORY_BROWSABLE));
                } catch (ActivityNotFoundException exception) {
                    Toast.makeText(MainActivity.this, "No browser is available.", Toast.LENGTH_SHORT).show();
                }
            } else if (request.isForMainFrame() && request.isRedirect()) {
                view.post(() -> {
                    if (view == web) showConnect(origin, "The server redirected to a different address.");
                });
            }
            return true;
        }

        @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame() && view == web) {
                showConnect(origin, "Cyrus could not load. Check your connection and try again.");
            }
        }

        @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse error) {
            if (request.isForMainFrame() && view == web) {
                showConnect(origin, "Cyrus returned an error. Check the server and try again.");
            }
        }

        @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            if (view == web) showConnect(origin, "The workspace closed. Connect again to reopen it.");
            return true;
        }
    }

    private final class WorkspaceChrome extends WebChromeClient {
        @Override public void onPermissionRequest(PermissionRequest request) {
            if (pendingMedia != null || !ServerAddress.matches(origin, request.getOrigin().toString())
                || !isWorkspaceOpen()) {
                request.deny();
                return;
            }
            List<String> needed = new ArrayList<>();
            for (String resource : request.getResources()) {
                String permission;
                switch (resource) {
                    case PermissionRequest.RESOURCE_AUDIO_CAPTURE:
                        permission = Manifest.permission.RECORD_AUDIO;
                        break;
                    case PermissionRequest.RESOURCE_VIDEO_CAPTURE:
                        permission = Manifest.permission.CAMERA;
                        break;
                    default:
                        request.deny();
                        return;
                }
                if (checkSelfPermission(permission) != PackageManager.PERMISSION_GRANTED) needed.add(permission);
            }
            if (needed.isEmpty()) {
                request.grant(request.getResources());
                return;
            }
            pendingMedia = request;
            requestPermissions(needed.toArray(new String[0]), MEDIA_PERMISSIONS);
        }

        @Override public void onPermissionRequestCanceled(PermissionRequest request) {
            if (request == pendingMedia) pendingMedia = null;
        }

        @Override public void onGeolocationPermissionsShowPrompt(String requestOrigin, GeolocationPermissions.Callback callback) {
            if (!ServerAddress.matches(origin, requestOrigin) || !isWorkspaceOpen()) {
                callback.invoke(requestOrigin, false, false);
                return;
            }
            if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) {
                callback.invoke(requestOrigin, true, false);
                return;
            }
            if (pendingLocation != null) pendingLocation.invoke(pendingLocationOrigin, false, false);
            pendingLocation = callback;
            pendingLocationOrigin = requestOrigin;
            requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION}, LOCATION);
        }

        @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (pendingImage != null || view != web || !isWorkspaceOpen()) return false;
            // The page's accept list (Gallery asks for images and videos) narrows what the system picker shows.
            List<String> accepted = new ArrayList<>();
            for (String type : params.getAcceptTypes()) if (type.contains("/")) accepted.add(type);
            Intent picker = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType(accepted.size() == 1 ? accepted.get(0) : "*/*");
            if (accepted.size() > 1) picker.putExtra(Intent.EXTRA_MIME_TYPES, accepted.toArray(new String[0]));
            try {
                pendingImage = callback;
                startActivityForResult(picker, PICK_IMAGE);
            } catch (ActivityNotFoundException exception) {
                finishImagePick(null);
                Toast.makeText(MainActivity.this, "No file picker is available.", Toast.LENGTH_SHORT).show();
            }
            return true;
        }

        @Override public void onShowCustomView(View view, CustomViewCallback callback) {
            if (fullscreen != null || !isWorkspaceOpen()) {
                callback.onCustomViewHidden();
                return;
            }
            fullscreen = view;
            fullscreenCallback = callback;
            root.addView(view, new FrameLayout.LayoutParams(-1, -1));
        }

        @Override public void onHideCustomView() {
            exitFullscreen();
        }
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code == LOCATION) {
            if (pendingLocation != null) pendingLocation.invoke(pendingLocationOrigin, results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED, false);
            pendingLocation = null;
            return;
        }
        if (code == CONTACTS) {
            if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) sendContacts();
            else deliverContacts("{\"error\":\"denied\"}");
            return;
        }
        if (code != MEDIA_PERMISSIONS || pendingMedia == null) return;
        PermissionRequest request = pendingMedia;
        pendingMedia = null;
        boolean granted = results.length == permissions.length && results.length > 0;
        for (int result : results) granted &= result == PackageManager.PERMISSION_GRANTED;
        if (granted && isWorkspaceOpen() && ServerAddress.matches(origin, request.getOrigin().toString())) {
            request.grant(request.getResources());
        } else {
            request.deny();
        }
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != PICK_IMAGE || pendingImage == null) return;
        Uri image = resultCode == RESULT_OK && data != null ? data.getData() : null;
        finishImagePick(image != null && "content".equals(image.getScheme()) && isWorkspaceOpen() ? image : null);
    }

    @Override public void onBackPressed() {
        if (fullscreen != null) exitFullscreen();
        else if (web != null && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
    }

    @Override protected void onPause() {
        if (web != null) web.onPause();
        CookieManager.getInstance().flush();
        super.onPause();
    }

    @Override protected void onDestroy() {
        closeWeb();
        network.shutdownNow();
        super.onDestroy();
    }

    /** What the workspace page can ask of the phone: its contact list, only after the user allows it. */
    private final class ContactsBridge {
        @JavascriptInterface public void request() {
            runOnUiThread(() -> {
                if (!isWorkspaceOpen()) return;
                if (checkSelfPermission(Manifest.permission.READ_CONTACTS) == PackageManager.PERMISSION_GRANTED) sendContacts();
                else requestPermissions(new String[]{Manifest.permission.READ_CONTACTS}, CONTACTS);
            });
        }
    }

    private void sendContacts() {
        network.execute(() -> {
            JSONArray list = new JSONArray();
            try (Cursor cursor = getContentResolver().query(ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
                    new String[]{ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME, ContactsContract.CommonDataKinds.Phone.NUMBER},
                    null, null, null)) {
                while (cursor != null && cursor.moveToNext() && list.length() < MAX_CONTACTS) {
                    String number = cursor.getString(1);
                    if (number == null) continue;
                    String name = cursor.getString(0);
                    list.put(new JSONObject().put("name", name == null ? number : name).put("number", number));
                }
            } catch (JSONException | SecurityException ignored) {
                deliverContacts("{\"error\":\"failed\"}");
                return;
            }
            deliverContacts(list.toString());
        });
    }

    private void deliverContacts(String json) {
        runOnUiThread(() -> {
            if (isWorkspaceOpen()) web.evaluateJavascript("window.onCyrusContacts&&window.onCyrusContacts(" + JSONObject.quote(json) + ")", null);
        });
    }

    private boolean isWorkspaceOpen() {
        return web != null && web.getUrl() != null && ServerAddress.matches(origin, web.getUrl());
    }

    private void finishImagePick(Uri image) {
        if (pendingImage == null) return;
        ValueCallback<Uri[]> callback = pendingImage;
        pendingImage = null;
        callback.onReceiveValue(image == null ? null : new Uri[]{image});
    }

    private void exitFullscreen() {
        if (fullscreen == null) return;
        root.removeView(fullscreen);
        fullscreen = null;
        WebChromeClient.CustomViewCallback callback = fullscreenCallback;
        fullscreenCallback = null;
        callback.onCustomViewHidden();
    }

    private void closeWeb() {
        exitFullscreen();
        finishImagePick(null);
        if (pendingMedia != null) {
            pendingMedia.deny();
            pendingMedia = null;
        }
        if (web == null) return;
        WebView previous = web;
        web = null;
        ((LinearLayout) previous.getParent()).removeView(previous);
        previous.destroy();
    }

    private LinearLayout column() {
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        return layout;
    }

    private TextView label(String name, int size, int color) {
        TextView label = new TextView(this);
        label.setText(name);
        label.setTextSize(size);
        label.setTextColor(color);
        return label;
    }

    private GradientDrawable rounded(int fill, int radius) {
        GradientDrawable drawable = new GradientDrawable();
        drawable.setColor(fill);
        drawable.setCornerRadius(dp(radius));
        return drawable;
    }

    private void add(LinearLayout parent, View child, int topMargin) {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2);
        params.topMargin = dp(topMargin);
        parent.addView(child, params);
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
