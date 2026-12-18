package com.animaprompt.toolkit;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import android.webkit.JavascriptInterface;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

/**
 * Bridge exposed to the local pages as `window.AnimaNative`.
 *
 * Everything runs on-device:
 *  - httpGet: only Google's public translate endpoint and MyMemory are allowed (HTTPS only)
 *  - loadHistory / saveHistory: SharedPreferences
 *  - copyText: system clipboard
 *  - readToolkitFile: read-only access to assets/upstream (the vendored project)
 *  - shareText: Android share sheet (plain text)
 */
public class AnimaBridge {
    private static final String PREFS = "anima_toolkit";
    private static final String KEY_HISTORY = "translator_history";

    private final Activity activity;
    private final Context appContext;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    public AnimaBridge(Activity activity) {
        this.activity = activity;
        this.appContext = activity.getApplicationContext();
    }

    // ------------------------------------------------------------ translation HTTP

    private final java.util.concurrent.ExecutorService pool = java.util.concurrent.Executors.newFixedThreadPool(2);
    private volatile Request current;

    private static class Request {
        volatile HttpURLConnection conn;
        volatile boolean stopped;
        volatile String result;
        java.util.concurrent.Future<?> task;
    }

    @JavascriptInterface
    public synchronized void beginTranslation(String url, int timeoutMs) {
        cancelTranslation();
        Request req = new Request();
        current = req;
        req.task = pool.submit(() -> req.result = httpGet(url, timeoutMs, req));
    }

    @JavascriptInterface
    public String translationResult() {
        Request req = current;
        return req == null ? error("请求已取消") : req.result;
    }

    @JavascriptInterface
    public synchronized void cancelTranslation() {
        Request req = current;
        current = null;
        if (req == null) return;
        req.stopped = true;
        req.task.cancel(true);
        HttpURLConnection conn = req.conn;
        if (conn != null) new Thread(conn::disconnect).start();
    }

    synchronized void close() {
        cancelTranslation();
        pool.shutdownNow();
    }

    private String httpGet(String url, int timeoutMs, Request req) {
        try {
            if (url == null) return error("请求地址为空");
            URL u = new URL(url);
            String scheme = u.getProtocol();
            String host = u.getHost() == null ? "" : u.getHost().toLowerCase(Locale.ROOT);
            boolean allowedHost = host.equals("translate.googleapis.com")
                    || host.equals("api.mymemory.translated.net");
            if (!"https".equalsIgnoreCase(scheme) || !allowedHost || u.getUserInfo()!=null
                    || !(host.equals("translate.googleapis.com") ? "/translate_a/single" : "/get").equals(u.getPath())) {
                return error("不允许的联网地址");
            }
            if (u.getPort() != -1 && u.getPort() != 443) {
                return error("不允许的联网端口");
            }

            int timeout = Math.max(1000, Math.min(timeoutMs > 0 ? timeoutMs : 8000, 15000));
            HttpURLConnection conn = (HttpURLConnection) u.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(timeout);
            conn.setReadTimeout(timeout);
            conn.setUseCaches(false);
            conn.setInstanceFollowRedirects(false);
            conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android) AnimaPromptToolkit/1.0");
            conn.setRequestProperty("Accept", "application/json,text/plain,*/*");
            try {
                req.conn = conn;
                if (req.stopped) return error("已取消");
                int code = conn.getResponseCode();
                if (code >= 300 && code < 400) return error("已拒绝重定向");
                InputStream stream = (code >= 200 && code < 300) ? conn.getInputStream() : conn.getErrorStream();
                String body = stream == null ? "" : readStringCapped(stream, 4 * 1024 * 1024);
                if (code < 200 || code >= 300) {
                    return error("HTTP " + code);
                }
                JSONObject out = new JSONObject();
                out.put("ok", true);
                out.put("body", body);
                return out.toString();
            } finally {
                req.conn = null;
                conn.disconnect();
            }
        } catch (SocketTimeoutException e) {
            return error("请求超时");
        } catch (UnknownHostException e) {
            return error("网络不可用");
        } catch (Exception e) {
            String msg = e.getMessage();
            return error((msg == null || msg.trim().isEmpty()) ? e.getClass().getSimpleName() : msg);
        }
    }

    // ------------------------------------------------------------ translation history

    @JavascriptInterface
    public String loadHistory() {
        try {
            String raw = appContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_HISTORY, "[]");
            if (raw == null || !raw.trim().startsWith("[")) return "[]";
            return raw;
        } catch (Exception e) {
            return "[]";
        }
    }

    @JavascriptInterface
    public boolean saveHistory(String json) {
        if (json == null || json.getBytes(StandardCharsets.UTF_8).length > 2097152) return false;
        try {
            if (new org.json.JSONArray(json).length() > 200) return false;
            return appContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                    .edit().putString(KEY_HISTORY, json).commit();
        } catch (Exception ignored) { return false; }
    }

    @JavascriptInterface
    public void exportFile(String path) {
        try {
            String checked = validateRelativePath(path);
            mainHandler.post(() -> ((ToolActivity)activity).exportFile(checked));
        } catch (IOException ignored) { }
    }

    // ------------------------------------------------------------ clipboard

    @JavascriptInterface
    public boolean copyText(final String text) {
        if (text == null) return false;
        try {
            mainHandler.post(() -> {
                try {
                    ClipboardManager cm = (ClipboardManager) appContext.getSystemService(Context.CLIPBOARD_SERVICE);
                    if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("Anima Prompt Toolkit", text));
                } catch (Exception ignored) {
                }
            });
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    // ------------------------------------------------------------ vendored project files

    @JavascriptInterface
    public String readToolkitFile(String path) {
        try {
            String checked = validateRelativePath(path);
            byte[] bytes;
            try (InputStream in = appContext.getAssets().open("upstream/" + checked)) {
                bytes = readBytesCapped(in, 4 * 1024 * 1024);
            }
            JSONObject out = new JSONObject();
            out.put("ok", true);
            out.put("size", bytes.length);
            out.put("content", new String(bytes, StandardCharsets.UTF_8));
            return out.toString();
        } catch (Exception e) {
            String msg = e.getMessage();
            return error((msg == null || msg.trim().isEmpty()) ? "读取失败" : msg);
        }
    }

    private static String validateRelativePath(String path) throws IOException {
        if (path == null || path.isEmpty()) throw new IOException("文件路径为空");
        if (path.length() > 240) throw new IOException("文件路径过长");
        if (path.startsWith("/") || path.startsWith("\\") || path.contains("..") || path.contains("\\")) {
            throw new IOException("非法文件路径");
        }
        for (int i = 0; i < path.length(); i++) {
            char c = path.charAt(i);
            if (c < 0x20 || c == 0x7f) throw new IOException("非法文件路径");
        }
        return path;
    }

    // ------------------------------------------------------------ share sheet

    @JavascriptInterface
    public void shareText(final String title, final String text) {
        final String safeTitle = title == null ? "Anima Prompt Toolkit" : title;
        final String safeText = text == null ? "" : text;
        mainHandler.post(() -> {
            try {
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType("text/plain");
                send.putExtra(Intent.EXTRA_SUBJECT, safeTitle);
                send.putExtra(Intent.EXTRA_TEXT, safeText);
                Intent chooser = Intent.createChooser(send, "分享 " + safeTitle);
                if (activity.isFinishing()) return;
                activity.startActivity(chooser);
            } catch (Exception e) {
                Toast.makeText(appContext, "无法调起分享，请用「复制全文」", Toast.LENGTH_SHORT).show();
            }
        });
    }

    // ------------------------------------------------------------ helpers

    private static String error(String message) {
        try {
            JSONObject out = new JSONObject();
            out.put("ok", false);
            out.put("error", message);
            return out.toString();
        } catch (Exception e) {
            return "{\"ok\":false,\"error\":\"unknown\"}";
        }
    }

    private static String readStringCapped(InputStream in, int cap) throws IOException {
        return new String(readBytesCapped(in, cap), StandardCharsets.UTF_8);
    }

    private static byte[] readBytesCapped(InputStream in, int cap) throws IOException {
        try (InputStream input = in; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = input.read(buf)) != -1) {
                if (out.size() + n > cap) throw new IOException("文件过大");
                out.write(buf, 0, n);
            }
            return out.toByteArray();
        }
    }
}
