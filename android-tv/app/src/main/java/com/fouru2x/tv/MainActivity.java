package com.fouru2x.tv;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Build;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import org.json.JSONObject;

/** Thin Android TV host for the existing first-party TV UI. No token handling or JS bridge. */
public final class MainActivity extends Activity {
    private static final String HOME = "https://tv.4u2x.com/tv";
    private static final int PICK_FILE = 21;
    private FrameLayout root;
    private WebView web;
    private View customView;
    private WebChromeClient.CustomViewCallback customCallback;
    private ValueCallback<Uri[]> fileCallback;
    private LinearLayout errorView;
    private boolean failed = false;

    private boolean allowed(Uri uri) {
        return uri != null && "https".equalsIgnoreCase(uri.getScheme())
            && "tv.4u2x.com".equalsIgnoreCase(uri.getHost())
            && (uri.getPort() == -1 || uri.getPort() == 443)
            && uri.getUserInfo() == null;
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        web = new WebView(this);
        web.setBackgroundColor(Color.BLACK);
        web.setFocusable(true);
        web.setFocusableInTouchMode(true);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true); // system document picker for local subtitles only
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        settings.setSafeBrowsingEnabled(true);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        WebView.setWebContentsDebuggingEnabled(false);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) {
                return request.isForMainFrame() && !allowed(request.getUrl());
            }
            @Override public void onPageStarted(WebView v, String url, android.graphics.Bitmap icon) {
                if (!allowed(Uri.parse(url))) { v.stopLoading(); showError("已阻止非本站页面"); return; }
                clearError();
            }
            @Override public void onReceivedError(WebView v, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) showError("无法连接 4U2X，请检查网络");
            }
            @Override public void onReceivedHttpError(WebView v, WebResourceRequest request, WebResourceResponse error) {
                if (request.isForMainFrame() && error.getStatusCode() >= 500) showError("网站暂时不可用");
            }
            @Override public void onPageFinished(WebView v, String url) {
                if (!failed) v.requestFocus();
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onShowCustomView(View view, CustomViewCallback callback) {
                if (customView != null) { callback.onCustomViewHidden(); return; }
                customView = view; customCallback = callback;
                root.addView(view, new FrameLayout.LayoutParams(-1,-1));
                web.setVisibility(View.INVISIBLE);
                view.requestFocus();
                immersive();
            }
            @Override public void onHideCustomView() { hideCustomView(); }
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (!allowed(Uri.parse(view.getUrl()))) { callback.onReceiveValue(null); return true; }
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                try { startActivityForResult(intent, PICK_FILE); }
                catch (Exception e) { fileCallback.onReceiveValue(null); fileCallback = null; }
                return true;
            }
        });
        root.addView(web, new FrameLayout.LayoutParams(-1,-1));
        setContentView(root);
        immersive();
        if (state == null || web.restoreState(state) == null || web.getUrl() == null || !allowed(Uri.parse(web.getUrl()))) web.loadUrl(HOME);
        web.requestFocus();
    }

    private void immersive() {
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) {
                c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                c.hide(WindowInsets.Type.systemBars());
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION |
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN |
                View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
        }
    }

    private void hideCustomView() {
        if (customView == null) return;
        root.removeView(customView);
        customView = null;
        web.setVisibility(View.VISIBLE);
        WebChromeClient.CustomViewCallback callback = customCallback;
        customCallback = null;
        if (callback != null) callback.onCustomViewHidden();
        web.requestFocus();
        immersive();
    }

    private void clearError() {
        failed = false;
        if (errorView != null) { root.removeView(errorView); errorView = null; }
    }

    private void showError(String message) {
        clearError();
        failed = true;
        errorView = new LinearLayout(this);
        errorView.setOrientation(LinearLayout.VERTICAL);
        errorView.setGravity(Gravity.CENTER);
        errorView.setBackgroundColor(Color.rgb(16,19,24));
        TextView text = new TextView(this);
        text.setText(message); text.setTextColor(Color.WHITE); text.setTextSize(24);
        errorView.addView(text);
        Button retry = new Button(this); retry.setText("重新连接");
        retry.setOnClickListener(v -> { clearError(); web.loadUrl(HOME); });
        errorView.addView(retry);
        root.addView(errorView,new FrameLayout.LayoutParams(-1,-1));
        retry.requestFocus();
    }

    private boolean onSite() { String url = web.getUrl(); return url != null && allowed(Uri.parse(url)); }
    private void webKey(String key, String code, int number, boolean repeat) {
        if (!onSite()) return;
        // Match the site's existing remote event vocabulary, with one dispatch per press.
        String js = "(function(){var t=document.activeElement||document.body||window;" +
            "for(var type of ['keydown','keyup']){var e=new KeyboardEvent(type,{key:" +
            JSONObject.quote(key) + ",code:" + JSONObject.quote(code) +
            ",bubbles:true,cancelable:true,repeat:" + repeat +
            "});try{Object.defineProperty(e,'keyCode',{get:()=>"+number+
            "});Object.defineProperty(e,'which',{get:()=>"+number+"});}catch(_){}t.dispatchEvent(e);}})()";
        web.evaluateJavascript(js, null);
    }

    @Override public boolean dispatchKeyEvent(KeyEvent event) {
        if (web == null || failed || customView != null || !onSite()) return super.dispatchKeyEvent(event);
        int k = event.getKeyCode();
        String key = null;
        int number = 0;
        switch (k) {
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE: key = "MediaPlayPause"; number = 179; break;
            case KeyEvent.KEYCODE_MEDIA_PLAY: key = "MediaPlay"; number = 415; break;
            case KeyEvent.KEYCODE_MEDIA_PAUSE: key = "MediaPause"; number = 19; break;
            case KeyEvent.KEYCODE_MENU: key = "ContextMenu"; number = 93; break;
        }
        if (key != null) {
            if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) webKey(key,key,number,false);
            return true;
        }
        // Give Chromium a real Enter key so text entry and website button activation work.
        if (k == KeyEvent.KEYCODE_DPAD_CENTER) {
            KeyEvent mapped = new KeyEvent(event.getDownTime(), event.getEventTime(), event.getAction(),
                KeyEvent.KEYCODE_ENTER, event.getRepeatCount(), event.getMetaState(), event.getDeviceId(),
                event.getScanCode(), event.getFlags(), event.getSource());
            return super.dispatchKeyEvent(mapped);
        }
        return super.dispatchKeyEvent(event);
    }

    @Override public void onBackPressed() {
        if (customView != null) { hideCustomView(); return; }
        if (failed || !onSite()) { finish(); return; }
        web.evaluateJavascript("(function(){return location.pathname==='/tv'&&!document.querySelector('[aria-modal=true],[data-tv-record-menu]');})()", value -> {
            if ("true".equals(value)) {
                new AlertDialog.Builder(this).setTitle("退出 4U2X？")
                    .setNegativeButton("取消",null).setPositiveButton("退出",(d,w)->finish()).show();
            } else if (onSite()) {
                String p = Uri.parse(web.getUrl()).getPath();
                if ("/tv/login".equals(p)) finish();
                else webKey("Escape","Escape",27,false);
            }
        });
    }

    @Override public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused) immersive();
    }
    @Override protected void onResume() { super.onResume(); if (web != null) web.onResume(); immersive(); }
    @Override protected void onPause() { if (web != null) web.onPause(); super.onPause(); }
    @Override protected void onStop() { CookieManager.getInstance().flush(); super.onStop(); }
    @Override protected void onSaveInstanceState(Bundle state) { if(web != null) web.saveState(state); super.onSaveInstanceState(state); }
    @Override protected void onActivityResult(int requestCode,int resultCode,Intent data) {
        super.onActivityResult(requestCode,resultCode,data);
        if(requestCode == PICK_FILE && fileCallback != null) {
            fileCallback.onReceiveValue(resultCode == RESULT_OK && data != null && data.getData() != null ? new Uri[]{data.getData()} : null);
            fileCallback = null;
        }
    }
    @Override protected void onDestroy() {
        if(fileCallback != null) fileCallback.onReceiveValue(null);
        if(customView != null) hideCustomView();
        if(web != null) { root.removeView(web); web.stopLoading(); web.destroy(); }
        super.onDestroy();
    }
}
