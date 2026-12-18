package com.animaprompt.toolkit;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/** Home hub: the warm terminal-style command menu. */
public class MainActivity extends Activity {
    private static final String HOME_URL = "file:///android_asset/app/home.html";

    private WebView webView;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        View root = findViewById(R.id.root);
        WebUi.edgeToEdge(this, root);

        webView = findViewById(R.id.webView);
        WebUi.prepareWebView(webView);
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !isLocalPage(request.getUrl());
            }

            @SuppressWarnings("deprecation")
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return !isLocalPage(Uri.parse(url));
            }
        });

        webView.addJavascriptInterface(new HomeBridge(), "AnimaHost");

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState);
        } else {
            webView.loadUrl(HOME_URL);
        }
    }

    private static boolean isLocalPage(Uri uri) {
        if (uri == null) return false;
        String s = uri.toString();
        return s.startsWith("file:///android_asset/app/");
    }

    private final class HomeBridge {
        @JavascriptInterface
        public void openTool(final String tool) {
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed()) return;
                String page;
                String title;
                if ("handbook".equals(tool)) {
                    page = "handbook.html";
                    title = getString(R.string.title_handbook);
                } else if ("translator".equals(tool)) {
                    page = "translator.html";
                    title = getString(R.string.title_translator);
                } else if ("files".equals(tool)) {
                    page = "files.html";
                    title = getString(R.string.title_files);
                } else {
                    return;
                }
                Intent intent = new Intent(MainActivity.this, ToolActivity.class);
                intent.putExtra(ToolActivity.EXTRA_PAGE, page);
                intent.putExtra(ToolActivity.EXTRA_TITLE, title);
                startActivity(intent);
            });
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (webView != null) webView.saveState(outState);
    }

    @Override
    public void onBackPressed() {
        finish();
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.removeJavascriptInterface("AnimaHost");
            webView.stopLoading();
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
