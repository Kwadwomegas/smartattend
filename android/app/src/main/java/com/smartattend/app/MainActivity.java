package com.smartattend.app;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Bundle;
import androidx.annotation.NonNull;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;

/**
 * SmartAttend MainActivity.
 *
 * Pre-requests CAMERA and LOCATION at launch so that when the WebView
 * calls getUserMedia() (face scan) or navigator.geolocation (GPS clock-in)
 * Android has already granted the runtime permissions.
 */
public class MainActivity extends BridgeActivity {

    private static final int PERM_REQUEST_CODE = 101;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        requestEssentialPermissions();
    }

    private void requestEssentialPermissions() {
        String[] required = {
            Manifest.permission.CAMERA,
            Manifest.permission.ACCESS_FINE_LOCATION,
            Manifest.permission.ACCESS_COARSE_LOCATION,
        };

        boolean anyDenied = false;
        for (String perm : required) {
            if (ContextCompat.checkSelfPermission(this, perm)
                    != PackageManager.PERMISSION_GRANTED) {
                anyDenied = true;
                break;
            }
        }

        if (anyDenied) {
            ActivityCompat.requestPermissions(this, required, PERM_REQUEST_CODE);
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode,
                                           @NonNull String[] permissions,
                                           @NonNull int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
    }
}
