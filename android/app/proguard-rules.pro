# No shrinking is enabled for this app. If minification is enabled later, keep the
# @JavascriptInterface bridge methods used by the local WebView pages.
-keepclassmembers class com.animaprompt.toolkit.** {
    @android.webkit.JavascriptInterface <methods>;
}
