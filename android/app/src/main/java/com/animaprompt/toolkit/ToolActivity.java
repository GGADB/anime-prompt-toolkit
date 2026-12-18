package com.animaprompt.toolkit;

import android.app.Activity;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.ImageButton;
import android.widget.TextView;

/** Full-screen web tool (translator / prompt directory / toolkit files) with a slim native toolbar. */
public class ToolActivity extends Activity {
    static final String EXTRA_PAGE = "page";
    static final String EXTRA_TITLE = "title";

    private WebView webView;
    private AnimaBridge bridge;
    private String pendingFile;

    void exportFile(String path) {
        if (isFinishing() || isDestroyed() || pendingFile != null) return;
        pendingFile = path;
        boolean json = path.endsWith(".json");
        String name = new java.io.File(path).getName();
        android.content.Intent save = new android.content.Intent(android.content.Intent.ACTION_CREATE_DOCUMENT)
                .addCategory(android.content.Intent.CATEGORY_OPENABLE)
                .setType(json ? "application/json" : "text/plain")
                .putExtra(android.content.Intent.EXTRA_TITLE, json ? name : name+".txt");
        try { startActivityForResult(save, 42); }
        catch (RuntimeException ex) { pendingFile = null; notifyExport("无法打开系统文件选择器"); }
    }

    private void notifyExport(String text) {
        android.widget.Toast.makeText(getApplicationContext(), text, android.widget.Toast.LENGTH_SHORT).show();
    }

    @Override protected void onActivityResult(int request, int result, android.content.Intent data) {
        super.onActivityResult(request,result,data);
        if (request != 42) return;
        String file = pendingFile;
        pendingFile = null;
        if (result != RESULT_OK || file == null || data == null || data.getData() == null) return;
        Uri uri = data.getData();
        new Thread(() -> {
            try (java.io.InputStream in = getAssets().open("upstream/"+file);
                 java.io.OutputStream out = getContentResolver().openOutputStream(uri,"wt")) {
                byte[] buf = new byte[32768];
                int n;
                while ((n=in.read(buf))!=-1) out.write(buf,0,n);
            } catch (Exception e) {
                runOnUiThread(() -> notifyExport("导出失败，请检查空间和保存位置"));
                return;
            }
            runOnUiThread(() -> notifyExport("文件已保存"));
        }).start();
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_tool);

        View root = findViewById(R.id.root);
        WebUi.edgeToEdge(this, root);

        String page = getIntent().getStringExtra(EXTRA_PAGE);
        String title = getIntent().getStringExtra(EXTRA_TITLE);
        if (!"handbook.html".equals(page) && !"translator.html".equals(page) && !"files.html".equals(page)) {
            finish();
            return;
        }

        TextView titleText = findViewById(R.id.titleText);
        titleText.setText(title == null ? getString(R.string.app_name) : title);

        ImageButton backButton = findViewById(R.id.backButton);
        backButton.setOnClickListener(v -> handleBack());

        webView = findViewById(R.id.webView);
        WebUi.prepareWebView(webView);
        bridge = new AnimaBridge(this);
        if(savedInstanceState!=null) pendingFile=savedInstanceState.getString("export");
        webView.addJavascriptInterface(bridge, "AnimaNative");
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !isAllowedToolUrl(request.getUrl());
            }

            @SuppressWarnings("deprecation")
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return !isAllowedToolUrl(Uri.parse(url));
            }
        });

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState);
        } else {
            webView.loadUrl("file:///android_asset/app/" + page);
        }
    }

    /** Only pages under assets/app/ may load in this WebView. */
    private static boolean isAllowedToolUrl(Uri uri) {
        if (uri == null) return false;
        String s = uri.toString();
        return s.startsWith("file:///android_asset/app/");
    }

    private void handleBack() {
        // The only in-tool navigation is files.html → file.html (viewer).
        String current = webView == null ? null : webView.getUrl();
        if (current != null && current.contains("/app/file.html") && webView.canGoBack()) {
            webView.goBack();
        } else {
            finish();
        }
    }

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        handleBack();
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        outState.putString("export",pendingFile);
        if (webView != null) webView.saveState(outState);
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.removeJavascriptInterface("AnimaNative");
            webView.stopLoading();
            webView.destroy();
            webView = null;
        }
        if (bridge != null) bridge.close();
        super.onDestroy();
    }
}
