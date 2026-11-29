package com.agydesktop.mobile;

import android.graphics.Color;
import android.os.Bundle;
import android.view.Window;
import android.webkit.WebView;

import androidx.activity.OnBackPressedCallback;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private static final int PORCELAIN_CANVAS_BG = Color.parseColor("#F6F7F9");
    private static final int PORCELAIN_NAV_BG = Color.parseColor("#FFFFFF");

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Capacitor 6 requires custom plugins to be registered before super.onCreate()
        registerPlugin(AgyNativePlugin.class);
        super.onCreate(savedInstanceState);

        configurePorcelainSystemBars();
        configureWebViewBackground();
        configureBackNavigation();
    }

    private void configurePorcelainSystemBars() {
        Window window = getWindow();
        if (window == null) {
            return;
        }
        window.setStatusBarColor(PORCELAIN_CANVAS_BG);
        window.setNavigationBarColor(PORCELAIN_NAV_BG);

        WindowInsetsControllerCompat controller =
                new WindowInsetsControllerCompat(window, window.getDecorView());
        controller.setAppearanceLightStatusBars(true);
        controller.setAppearanceLightNavigationBars(true);
    }

    private void configureWebViewBackground() {
        WebView webView = getBridge() != null ? getBridge().getWebView() : null;
        if (webView != null) {
            webView.setBackgroundColor(PORCELAIN_CANVAS_BG);
        }
    }

    private void configureBackNavigation() {
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView webView = getBridge() != null ? getBridge().getWebView() : null;
                if (webView != null && webView.canGoBack()) {
                    webView.goBack();
                    return;
                }
                moveTaskToBack(true);
            }
        });
    }
}
