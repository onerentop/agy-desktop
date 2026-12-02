package com.agydesktop.mobile;

import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.webkit.WebView;

import androidx.activity.OnBackPressedCallback;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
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
        configureEdgeToEdgeInsets();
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

    private void configureEdgeToEdgeInsets() {
        if (Build.VERSION.SDK_INT < 35) {
            return;
        }
        View contentView = findViewById(android.R.id.content);
        if (contentView == null) {
            return;
        }
        contentView.setBackgroundColor(PORCELAIN_CANVAS_BG);
        ViewCompat.setOnApplyWindowInsetsListener(contentView, (view, windowInsets) -> {
            Insets systemBars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
            );
            Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
            int bottomInset = Math.max(systemBars.bottom, ime.bottom);
            view.setPadding(systemBars.left, systemBars.top, systemBars.right, bottomInset);
            return WindowInsetsCompat.CONSUMED;
        });
        ViewCompat.requestApplyInsets(contentView);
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
