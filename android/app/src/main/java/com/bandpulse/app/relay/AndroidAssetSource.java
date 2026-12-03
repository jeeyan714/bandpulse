package com.bandpulse.app.relay;

import android.content.res.AssetManager;

import java.io.IOException;
import java.io.InputStream;

/** Serves Capacitor's copied web build from the APK's assets/public directory. */
public class AndroidAssetSource implements LanRelayServer.AssetSource {

    private final AssetManager assets;

    public AndroidAssetSource(AssetManager assets) {
        this.assets = assets;
    }

    @Override
    public InputStream open(String path) throws IOException {
        return assets.open("public/" + path);
    }
}
