package com.rivalascent.game;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.graphics.Color;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import android.window.OnBackInvokedDispatcher;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Collections;
import java.util.Locale;
import java.util.HashMap;

/** Shows the game (assets/www) in full screen. Nothing is loaded from the internet. */
public final class MainActivity extends Activity {
    /** A made-up address that only exists inside this window; its files come from the app itself. */
    private static final String HOST = "appassets.androidplatform.net";
    private static final int OLDEST_WEBVIEW = 105;

    private WebView web;
    private PhoneLink phones;
    private long started;
    private long lastBack = -10_000;

    @Override
    protected void onCreate(Bundle state) {
        started = SystemClock.elapsedRealtime();
        super.onCreate(state);
        WindowManager.LayoutParams look = getWindow().getAttributes();
        if (Build.VERSION.SDK_INT >= 30) look.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS;
        else if (Build.VERSION.SDK_INT >= 28) look.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        // A preference, so Android can choose a supported mode or save power.
        look.preferredRefreshRate = 60f;
        getWindow().setAttributes(look);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        setVolumeControlStream(AudioManager.STREAM_MUSIC);
        if (Build.VERSION.SDK_INT >= 33)
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::goBack);
        if (webViewVersion() < OLDEST_WEBVIEW) askForUpdate();
        else openGame();
    }

    private void mark(String stage) {
        if (BuildConfig.DEBUG) Log.d("RivalStartup", stage + " +" + (SystemClock.elapsedRealtime() - started) + " ms");
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void openGame() {
        mark("creating WebView");
        web = new WebView(this);
        mark("WebView created");
        web.setBackgroundColor(Color.rgb(0x16, 0x18, 0x22));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setVerticalScrollBarEnabled(false);
        web.setHorizontalScrollBarEnabled(false);
        // Holding a button must not select text or buzz.
        web.setOnLongClickListener(v -> true);
        web.setHapticFeedbackEnabled(false);
        web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, true);

        WebSettings set = web.getSettings();
        set.setJavaScriptEnabled(true);
        set.setDomStorageEnabled(true);
        set.setMediaPlaybackRequiresUserGesture(false);
        set.setUseWideViewPort(true);
        set.setTextZoom(100);
        set.setSupportZoom(false);
        set.setAllowFileAccess(false);
        set.setAllowContentAccess(false);
        set.setBlockNetworkLoads(true);
        set.setGeolocationEnabled(false);
        set.setUserAgentString(set.getUserAgentString() + " RivalAscentApp/" + BuildConfig.VERSION_NAME);
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);

        web.setWebViewClient(new Files());
        phones = new PhoneLink(web, "https://" + HOST);
        setContentView(web, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        fullScreen();
        web.requestFocus();
        // The debug build can be driven by test scripts.
        mark("loadUrl");
        web.loadUrl("https://" + HOST + "/index.html" + (BuildConfig.DEBUG ? "#test" : ""));
    }

    /** Answers every request of the page from the files in the app. */
    private final class Files extends WebViewClient {
        @Override
        public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
            if (view == web) {
                mark("navigation");
                phones.leave();
            }
        }

        @Override
        public void onPageCommitVisible(WebView view, String url) {
            if (view != web) return;
            // The launch colour covers startup. From here the opaque, full-window
            // WebView covers it completely, including during a page reload.
            getWindow().setBackgroundDrawable(null);
            if (BuildConfig.DEBUG) mark("first content, hardware=" + view.isHardwareAccelerated());
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            String path = url.getPath();
            if (local(url) && path != null) {
                try {
                    HashMap<String, String> headers = new HashMap<>();
                    headers.put("Cache-Control", "no-store");
                    headers.put("X-Content-Type-Options", "nosniff");
                    return new WebResourceResponse(type(path), null, 200, "OK",
                            headers,
                            getAssets().open("www" + path));
                } catch (IOException missing) {
                    // answered below
                }
            }
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not found", Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return !local(request.getUrl());
        }

        private boolean local(Uri url) {
            return "https".equals(url.getScheme()) && HOST.equals(url.getAuthority());
        }

        /** Android took the memory of the page while the game was in the background: start it again. */
        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            if (view == web) {
                phones.destroy();
                phones = null;
                web = null;
                ((ViewGroup) view.getParent()).removeView(view);
                view.destroy();
                if (!isFinishing()) openGame();
            }
            return true;
        }
    }

    private static String type(String path) {
        switch (path.substring(path.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT)) {
            case "html": return "text/html";
            case "js": return "text/javascript";
            case "css": return "text/css";
            case "webmanifest": return "application/manifest+json";
            case "bin": return "application/octet-stream";
            case "json": return "application/json";
            case "svg": return "image/svg+xml";
            case "avif": return "image/avif";
            case "webp": return "image/webp";
            case "png": return "image/png";
            case "mp3": return "audio/mpeg";
            case "woff2": return "font/woff2";
            case "glb": return "model/gltf-binary";
            default: return "application/octet-stream";
        }
    }

    /** The page decides first: pause a fight, close a page, skip a film. In the main menu Back twice leaves the game. */
    private void goBack() {
        if (web == null) {
            finish();
            return;
        }
        web.evaluateJavascript("window.rivalBack ? rivalBack() : false", done -> {
            if ("true".equals(done)) return;
            long now = SystemClock.uptimeMillis();
            if (now - lastBack < 2500) finish();
            else Toast.makeText(this, R.string.leave, Toast.LENGTH_SHORT).show();
            lastBack = now;
        });
    }

    /** Android 12 and older; newer ones call goBack through the dispatcher. */
    @SuppressLint("GestureBackNavigation")
    @Override
    public void onBackPressed() {
        goBack();
    }

    @SuppressWarnings("deprecation")
    private void fullScreen() {
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            WindowInsetsController bars = getWindow().getInsetsController();
            if (bars == null) return;
            bars.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            bars.hide(WindowInsets.Type.systemBars());
        } else {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        }
    }

    @Override
    public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused) fullScreen();
    }

    @Override
    protected void onPause() {
        if (web != null) {
            phones.pause(true);
            web.evaluateJavascript("window.rivalPause && rivalPause()", null);
            web.onPause();
        }
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) {
            web.onResume();
            phones.pause(false);
            web.evaluateJavascript("window.rivalResume && rivalResume()", null);
        }
    }

    @Override
    protected void onStop() {
        // Ordinary backgrounding keeps the native heartbeat for at most 15 seconds.
        if (phones != null && isFinishing()) phones.leave();
        super.onStop();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onTrimMemory(int level) {
        super.onTrimMemory(level);
        // Keep the current match and WebGL context. Unused previews and
        // compressed assets can be read from the APK again.
        if (web != null && level >= TRIM_MEMORY_RUNNING_LOW)
            web.evaluateJavascript("window.rivalTrim && rivalTrim()", null);
    }

    @Override
    protected void onDestroy() {
        if (web != null) {
            phones.destroy();
            ((ViewGroup) web.getParent()).removeView(web);
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    private static int webViewVersion() {
        PackageInfo info = WebView.getCurrentWebViewPackage();
        if (info == null || info.versionName == null) return 0;
        try {
            return Integer.parseInt(info.versionName.split("\\.")[0]);
        } catch (NumberFormatException odd) {
            return OLDEST_WEBVIEW;
        }
    }

    private void askForUpdate() {
        new AlertDialog.Builder(this)
                .setTitle(R.string.old_title)
                .setMessage(R.string.old_text)
                .setCancelable(false)
                .setPositiveButton(R.string.old_update, (d, w) -> {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=com.google.android.webview")));
                    } catch (ActivityNotFoundException noStore) {
                        // no Play Store on this device
                    }
                    finish();
                })
                .setNegativeButton(R.string.old_try, (d, w) -> openGame())
                .show();
    }
}
