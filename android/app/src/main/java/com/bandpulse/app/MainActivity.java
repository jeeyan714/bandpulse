package com.bandpulse.app;

import android.os.Bundle;
import android.view.View;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;
import java.util.Locale;

public class MainActivity extends BridgeActivity {

    private Insets safeInsets = Insets.NONE;
    private WebView contentWebView;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(LanRelayPlugin.class);
        registerPlugin(BackgroundMetronomePlugin.class);
        registerPlugin(PermissionsPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        installSafeArea();
    }

    /**
     * Edge-to-edge is mandatory on recent Android versions, so push the system
     * bar and cutout insets into CSS variables. The web UI then keeps its app
     * bars and buttons below the status bar and above the gesture bar.
     */
    private void installSafeArea() {
        View root = findViewById(android.R.id.content);
        if (root == null || getBridge() == null) return;

        getBridge().addWebViewListener(new WebViewListener() {
            @Override
            public void onPageLoaded(WebView webView) {
                contentWebView = webView;
                pushSafeArea();
            }
        });

        ViewCompat.setOnApplyWindowInsetsListener(root, (view, windowInsets) -> {
            safeInsets = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
            );
            pushSafeArea();
            return windowInsets;
        });
        ViewCompat.requestApplyInsets(root);
    }

    private void pushSafeArea() {
        WebView webView = contentWebView;
        if (webView == null && getBridge() != null) webView = getBridge().getWebView();
        if (webView == null) return;

        float density = getResources().getDisplayMetrics().density;
        String js = String.format(
            Locale.US,
            "document.documentElement.style.setProperty('--safe-top','%.1fpx');" +
            "document.documentElement.style.setProperty('--safe-bottom','%.1fpx');" +
            "document.documentElement.style.setProperty('--safe-left','%.1fpx');" +
            "document.documentElement.style.setProperty('--safe-right','%.1fpx');",
            safeInsets.top / density,
            safeInsets.bottom / density,
            safeInsets.left / density,
            safeInsets.right / density
        );
        final WebView target = webView;
        target.post(() -> target.evaluateJavascript(js, null));
    }
}
