package com.bandpulse.app;

import com.bandpulse.app.relay.AndroidAssetSource;
import com.bandpulse.app.relay.LanRelayServer;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Logger;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.IOException;

/**
 * Exposes the embedded relay to the web UI. The relay starts with the app so
 * the host stage can immediately use ws://localhost:8787 without Termux.
 */
@CapacitorPlugin(name = "LanRelay")
public class LanRelayPlugin extends Plugin {

    private static final int DEFAULT_PORT = 8787;
    private LanRelayServer server;
    private int port = DEFAULT_PORT;

    @Override
    public void load() {
        try {
            startRelay(DEFAULT_PORT);
        } catch (IOException error) {
            Logger.error("LanRelay", "Could not start the embedded relay", error);
        }
    }

    @PluginMethod
    public void start(PluginCall call) {
        Integer requested = call.getInt("port", DEFAULT_PORT);
        try {
            startRelay(requested != null ? requested : DEFAULT_PORT);
            call.resolve(status());
        } catch (IOException error) {
            call.reject("Could not start the embedded relay: " + error.getMessage(), error);
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        stopRelay();
        JSObject result = new JSObject();
        result.put("running", false);
        call.resolve(result);
    }

    @PluginMethod
    public void status(PluginCall call) {
        call.resolve(status());
    }

    private synchronized void startRelay(int requestedPort) throws IOException {
        stopRelay();
        LanRelayServer next = new LanRelayServer(
            new AndroidAssetSource(getContext().getAssets()),
            requestedPort
        );
        next.startRelay();
        server = next;
        port = next.getListeningPort();
    }

    private synchronized void stopRelay() {
        if (server != null) {
            server.stop();
            server = null;
        }
    }

    private JSObject status() {
        JSObject result = new JSObject();
        result.put("running", server != null);
        result.put("port", port);
        JSArray addresses = new JSArray();
        for (String address : LanRelayServer.lanAddresses()) {
            addresses.put(address);
        }
        result.put("addresses", addresses);
        return result;
    }
}
