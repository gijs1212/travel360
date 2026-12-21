package com.travel360.tv;

import android.app.Activity;
import android.os.Bundle;
import android.graphics.Color;
import android.net.Uri;
import android.view.View;
import android.view.WindowManager;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.view.Gravity;

public final class TvActivity extends Activity {
    private static final String HOME = "https://travel360.gijsoverweel.nl/tv";
    private WebView web;
    private Button retry;

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION |
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
        FrameLayout screen = new FrameLayout(this);
        screen.setBackgroundColor(Color.BLACK);
        web = new WebView(this);
        web.setBackgroundColor(Color.BLACK);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setUserAgentString(web.getSettings().getUserAgentString() + " Travel360TV");
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.getSettings().setMediaPlaybackRequiresUserGesture(false);
        web.setFocusable(true);
        screen.addView(web, new FrameLayout.LayoutParams(-1, -1));
        retry = new Button(this);
        retry.setText("Geen verbinding. Opnieuw proberen");
        retry.setVisibility(View.GONE);
        FrameLayout.LayoutParams retryLayout = new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER);
        screen.addView(retry, retryLayout);
        retry.setOnClickListener(v -> {
            retry.setVisibility(View.GONE);
            web.setVisibility(View.VISIBLE);
            web.loadUrl(HOME);
            web.requestFocus();
        });
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                return !"https".equals(uri.getScheme()) || !"travel360.gijsoverweel.nl".equals(uri.getHost());
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) {
                    web.setVisibility(View.INVISIBLE);
                    retry.setVisibility(View.VISIBLE);
                    retry.requestFocus();
                }
            }
        });
        setContentView(screen);
        web.loadUrl(HOME);
        web.requestFocus();
    }

    @Override public void onPause() {
        super.onPause();
        web.onPause();
    }

    @Override public void onResume() {
        super.onResume();
        if (web != null) web.onResume();
    }

    @Override public void onDestroy() {
        web.destroy();
        super.onDestroy();
    }
}
