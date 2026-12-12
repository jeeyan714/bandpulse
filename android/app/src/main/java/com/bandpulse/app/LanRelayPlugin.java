package com.bandpulse.app;

import com.bandpulse.app.relay.AndroidAssetSource;
import com.bandpulse.app.relay.DiscoveryService;
import com.bandpulse.app.relay.LanRelayServer;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/**
 * Exposes the embedded relay to the web UI. The relay starts with the app so
 * the host stage can immediately use ws://localhost:8787 without Termux.
 */
@CapacitorPlugin(name = "LanRelay")
public class LanRelayPlugin extends Plugin {

    private static final int DEFAULT_PORT = 8787;
    private LanRelayServer server;
    private DiscoveryService.Responder discoveryResponder;
    private int port = DEFAULT_PORT;

    @Override
    public void load() {
        // Deliberately lazy: the host starts the relay when the host stage
        // opens. Starting it at launch lets a client (or a parallel app
        // instance) grab port 8787, which prevents the real host from binding.
    }

    /**
     * Finds BandPulse relays on the local /24 subnets. The client uses this
     * instead of asking the user for an IP address. A 32-way TCP probe keeps
     * a typical scan under a second on Wi-Fi.
     */
    @PluginMethod
    public void discover(PluginCall call) {
        final int port = call.getInt("port", DEFAULT_PORT);
        new Thread(() -> {
            try {
                List<DiscoveryService.Endpoint> endpoints = DiscoveryService.discover(port, 700);
                if (endpoints.isEmpty()) {
                    for (String address : findRelays(port)) {
                        endpoints.add(new DiscoveryService.Endpoint(address, port));
                    }
                }
                JSArray relays = new JSArray();
                for (DiscoveryService.Endpoint endpoint : endpoints) {
                    JSObject entry = new JSObject();
                    entry.put("address", endpoint.address);
                    entry.put("port", endpoint.port);
                    relays.put(entry);
                }
                JSObject result = new JSObject();
                result.put("relays", relays);
                call.resolve(result);
            } catch (Exception error) {
                call.reject("LAN discovery failed", error);
            }
        }, "BandPulseDiscovery").start();
    }

    private List<String> findRelays(int port) {
        Set<String> subnets = new LinkedHashSet<>();
        for (String address : LanRelayServer.lanAddresses()) {
            if (!isPrivateIpv4(address)) continue;
            int lastDot = address.lastIndexOf('.');
            if (lastDot > 0) subnets.add(address.substring(0, lastDot));
        }

        List<String> found = Collections.synchronizedList(new ArrayList<>());
        ExecutorService pool = Executors.newFixedThreadPool(64);
        int scannedSubnets = 0;
        for (String subnet : subnets) {
            // Two interfaces cover normal Wi-Fi + hotspot setups; scanning
            // every subnet would only add latency.
            if (scannedSubnets >= 2) break;
            scannedSubnets += 1;
            for (int host = 1; host < 255; host += 1) {
                final String ip = subnet + "." + host;
                pool.submit(() -> {
                    try (Socket socket = new Socket()) {
                        socket.connect(new InetSocketAddress(ip, port), 200);
                        found.add(ip);
                    } catch (Exception ignored) {
                        // No relay there; a closed/filtered port is expected.
                    }
                });
            }
        }
        pool.shutdown();
        try {
            pool.awaitTermination(3, TimeUnit.SECONDS);
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
        }
        pool.shutdownNow();
        List<String> result = new ArrayList<>(found);
        Collections.sort(result);
        return result;
    }

    private static boolean isPrivateIpv4(String ip) {
        return ip.startsWith("192.168.")
            || ip.startsWith("10.")
            || ip.matches("^172\\.(1[6-9]|2[0-9]|3[01])\\..*");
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
        discoveryResponder = new DiscoveryService.Responder(port);
        discoveryResponder.start();
    }

    private synchronized void stopRelay() {
        if (discoveryResponder != null) {
            discoveryResponder.stop();
            discoveryResponder = null;
        }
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
