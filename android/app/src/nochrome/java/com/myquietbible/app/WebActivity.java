package com.myquietbible.app;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.window.OnBackInvokedDispatcher;

/**
 * The app for stores whose devices have no Chrome (Amazon Fire tablets,
 * Huawei phones): the site in the device's own WebView, full screen, with the
 * microphone allowed for praying out loud. Only the "nochrome" build uses it
 * (app/build.gradle); the Google Play app still opens in Chrome.
 */
public class WebActivity extends Activity {
    private static final String HOST = "myquietbible.com";
    private static final int ASK_MIC = 1;
    private static final int PICK_FILE = 2;

    private WebView web;
    private PermissionRequest waitingForMic;
    private ValueCallback<Uri[]> waitingForFile;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(getColor(R.color.webBar));
        web = new WebView(this);
        root.addView(web);
        setContentView(root);

        // Android 11+: we place the page between the status bar, the
        // navigation bar and the keyboard ourselves (Android 15 draws apps edge
        // to edge whatever we ask). Older Android does it by itself.
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((View v, WindowInsets insets) -> {
                Insets i = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(i.left, i.top, i.right, i.bottom);
                return WindowInsets.CONSUMED;
            });
        }

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        // The site hides the Support page in store apps, as in the Google Play app.
        s.setUserAgentString(s.getUserAgentString() + " QuietBibleAndroid/1");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (!request.isForMainFrame()) return false;
                Uri url = request.getUrl();
                if (ours(url)) return false;
                // Other sites and mail links open in the device's own apps.
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, url));
                } catch (ActivityNotFoundException e) { /* nothing can open it */ }
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest request) {
                boolean mic = false;
                for (String r : request.getResources()) {
                    if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r)) mic = true;
                }
                if (!mic || !ours(request.getOrigin())) { request.deny(); return; }
                if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                    request.grant(new String[] { PermissionRequest.RESOURCE_AUDIO_CAPTURE });
                } else {
                    if (waitingForMic != null) waitingForMic.deny();
                    waitingForMic = request;
                    requestPermissions(new String[] { Manifest.permission.RECORD_AUDIO }, ASK_MIC);
                }
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (waitingForFile != null) waitingForFile.onReceiveValue(null);
                waitingForFile = callback;
                try {
                    startActivityForResult(params.createIntent(), PICK_FILE);
                } catch (ActivityNotFoundException e) {
                    waitingForFile = null;
                    callback.onReceiveValue(null);
                }
                return true;
            }
        });

        // Android 13+ (and always from Android 16 on): the back gesture goes
        // back a page in the Bible, and leaves the app from the first page.
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
        }

        if (savedInstanceState != null) web.restoreState(savedInstanceState);
        else web.loadUrl(startUrl(getIntent()));
    }

    private static boolean ours(Uri url) {
        return url != null && "https".equals(url.getScheme())
                && (HOST.equals(url.getHost()) || ("www." + HOST).equals(url.getHost()));
    }

    private String startUrl(Intent intent) {
        Uri link = intent == null ? null : intent.getData();
        return ours(link) ? link.toString() : getString(R.string.launchUrl);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (intent.getData() != null) web.loadUrl(startUrl(intent));
    }

    private void back() {
        if (web.canGoBack()) web.goBack();
        else finish();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        back();
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code != ASK_MIC || waitingForMic == null) return;
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) {
            waitingForMic.grant(new String[] { PermissionRequest.RESOURCE_AUDIO_CAPTURE });
        } else {
            waitingForMic.deny();
        }
        waitingForMic = null;
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if (code != PICK_FILE || waitingForFile == null) return;
        waitingForFile.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data));
        waitingForFile = null;
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }
}
