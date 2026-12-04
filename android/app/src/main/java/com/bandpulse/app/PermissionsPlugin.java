package com.bandpulse.app;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Runtime permissions the Android shell needs before it can show the
 * background-playback notification. Camera permission is requested by the
 * WebView when the QR scanner opens.
 */
@CapacitorPlugin(name = "Permissions")
public class PermissionsPlugin extends Plugin {

    private static final int NOTIFICATION_REQUEST = 9042;

    @PluginMethod
    public void requestNotifications(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            call.resolve();
            return;
        }
        if (
            ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED
        ) {
            call.resolve();
            return;
        }
        if (getActivity() == null) {
            call.resolve();
            return;
        }
        ActivityCompat.requestPermissions(
            getActivity(),
            new String[] { Manifest.permission.POST_NOTIFICATIONS },
            NOTIFICATION_REQUEST
        );
        call.resolve();
    }
}
