package com.bandpulse.app.relay;

import org.json.JSONObject;

import java.io.IOException;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Tiny LAN discovery protocol used by the Android host and client.
 *
 * The host answers a UDP request on port 8788 with its relay port. The reply
 * source address is the host's Wi-Fi IP, so the client never needs the user to
 * type an address. TCP scanning remains as a fallback for networks that filter
 * broadcast traffic.
 */
public final class DiscoveryService {

    public static final int DISCOVERY_PORT = 8788;
    private static final String APP = "bandpulse";
    private static final String REQUEST = "BANDPULSE_DISCOVER_V1";

    private DiscoveryService() {}

    public static final class Endpoint {
        public final String address;
        public final int port;

        public Endpoint(String address, int port) {
            this.address = address;
            this.port = port;
        }
    }

    /** Sends a request and returns every relay that answered within the window. */
    public static List<Endpoint> discover(int fallbackPort, int timeoutMs) {
        Map<String, Integer> found = new LinkedHashMap<>();
        try (DatagramSocket socket = new DatagramSocket()) {
            socket.setBroadcast(true);
            socket.setSoTimeout(150);
            byte[] request = REQUEST.getBytes(StandardCharsets.UTF_8);
            for (InetAddress target : targets()) {
                try {
                    socket.send(
                        new DatagramPacket(request, request.length, target, DISCOVERY_PORT)
                    );
                } catch (IOException ignored) {
                    // One interface may reject broadcast while another works.
                }
            }

            long deadline = System.currentTimeMillis() + timeoutMs;
            long firstReplyAt = 0;
            byte[] buffer = new byte[1024];
            while (System.currentTimeMillis() < deadline) {
                DatagramPacket packet = new DatagramPacket(buffer, buffer.length);
                try {
                    socket.receive(packet);
                } catch (SocketTimeoutException ignored) {
                    continue;
                }
                String text = new String(
                    packet.getData(),
                    0,
                    packet.getLength(),
                    StandardCharsets.UTF_8
                );
                try {
                    JSONObject body = new JSONObject(text);
                    if (!APP.equals(body.optString("app"))) continue;
                    String address = packet.getAddress().getHostAddress();
                    int port = body.optInt("port", fallbackPort);
                    if (!found.containsKey(address)) {
                        found.put(address, port);
                        if (firstReplyAt == 0) firstReplyAt = System.currentTimeMillis();
                    }
                } catch (Exception ignored) {
                    // Not one of ours.
                }
                // Give a second host on the same Wi-Fi a moment to answer.
                if (firstReplyAt > 0 && System.currentTimeMillis() - firstReplyAt > 150) {
                    break;
                }
            }
        } catch (IOException ignored) {
            // Fall through to the TCP fallback.
        }

        List<Endpoint> result = new ArrayList<>();
        for (Map.Entry<String, Integer> entry : found.entrySet()) {
            result.add(new Endpoint(entry.getKey(), entry.getValue()));
        }
        return result;
    }

    private static List<InetAddress> targets() {
        List<InetAddress> targets = new ArrayList<>();
        try {
            targets.add(InetAddress.getByName("255.255.255.255"));
        } catch (IOException ignored) {
            // No global broadcast target.
        }
        for (String address : LanRelayServer.lanAddresses()) {
            if (!isPrivateIpv4(address)) continue;
            // Unicast to this device itself covers two app instances on one
            // phone even when the Wi-Fi stack does not loop broadcast back.
            try {
                targets.add(InetAddress.getByName(address));
            } catch (IOException ignored) {
                // Skip a malformed address.
            }
            int dot = address.lastIndexOf('.');
            if (dot > 0) {
                try {
                    targets.add(InetAddress.getByName(address.substring(0, dot) + ".255"));
                } catch (IOException ignored) {
                    // Skip a malformed subnet.
                }
            }
        }
        return targets;
    }

    private static boolean isPrivateIpv4(String ip) {
        return ip.startsWith("192.168.")
            || ip.startsWith("10.")
            || ip.matches("^172\\.(1[6-9]|2[0-9]|3[01])\\..*");
    }

    /**
     * Runs on the host while the relay is up. One request produces an immediate
     * unicast reply, which is far quicker than a /24 TCP scan.
     */
    public static final class Responder {
        private final int relayPort;
        private volatile boolean running;
        private DatagramSocket socket;
        private Thread thread;

        public Responder(int relayPort) {
            this.relayPort = relayPort;
        }

        public void start() {
            if (running) return;
            try {
                DatagramSocket next = new DatagramSocket(null);
                next.setReuseAddress(true);
                next.setBroadcast(true);
                next.bind(new InetSocketAddress(DISCOVERY_PORT));
                next.setSoTimeout(1_000);
                socket = next;
                running = true;
                thread = new Thread(this::loop, "BandPulseDiscoveryResponder");
                thread.start();
            } catch (IOException ignored) {
                running = false;
            }
        }

        private void loop() {
            byte[] response = (
                "{\"app\":\"" + APP + "\",\"v\":1,\"port\":" + relayPort + "}"
            ).getBytes(StandardCharsets.UTF_8);
            byte[] buffer = new byte[512];
            while (running) {
                DatagramPacket packet = new DatagramPacket(buffer, buffer.length);
                try {
                    socket.receive(packet);
                } catch (SocketTimeoutException ignored) {
                    continue;
                } catch (IOException error) {
                    break;
                }
                String text = new String(
                    packet.getData(),
                    0,
                    packet.getLength(),
                    StandardCharsets.UTF_8
                );
                if (!REQUEST.equals(text)) continue;
                try {
                    socket.send(
                        new DatagramPacket(
                            response,
                            response.length,
                            packet.getAddress(),
                            packet.getPort()
                        )
                    );
                } catch (IOException ignored) {
                    // The requester may have gone away.
                }
            }
        }

        public void stop() {
            running = false;
            if (socket != null) {
                socket.close();
                socket = null;
            }
            Thread current = thread;
            thread = null;
            if (current != null) {
                try {
                    current.join(500);
                } catch (InterruptedException error) {
                    Thread.currentThread().interrupt();
                }
            }
        }
    }
}
