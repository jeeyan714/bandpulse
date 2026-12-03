package com.bandpulse.app.relay;

import fi.iki.elonen.NanoHTTPD;
import fi.iki.elonen.NanoHTTPD.IHTTPSession;
import fi.iki.elonen.NanoHTTPD.Response;
import fi.iki.elonen.NanoHTTPD.Response.Status;
import fi.iki.elonen.NanoWSD;
import fi.iki.elonen.NanoWSD.WebSocket;
import fi.iki.elonen.NanoWSD.WebSocketFrame;
import fi.iki.elonen.NanoWSD.WebSocketFrame.CloseCode;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * The same dumb star relay as server/index.mjs, embedded in the Android app.
 * It serves the built web app from assets/public and relays room messages over
 * WebSockets on one port, so a phone can host the whole band offline.
 */
public class LanRelayServer extends NanoWSD {

    public interface AssetSource {
        InputStream open(String path) throws IOException;
    }

    private static final String INDEX = "index.html";
    private final AssetSource assets;
    private final long startedAt = System.currentTimeMillis();
    private final Map<String, Room> rooms = new LinkedHashMap<>();

    public LanRelayServer(AssetSource assets, int port) {
        super(port);
        this.assets = assets;
    }

    public void startRelay() throws IOException {
        start(SOCKET_READ_TIMEOUT, false);
    }

    @Override
    protected Response serveHttp(IHTTPSession session) {
        String uri = session.getUri();
        if (uri == null || uri.isEmpty()) {
            uri = "/";
        }
        if ("/api/health".equals(uri)) {
            return healthResponse();
        }
        if ("/api/rooms".equals(uri)) {
            return roomsResponse();
        }
        return assetResponse(uri);
    }

    @Override
    protected WebSocket openWebSocket(IHTTPSession handshake) {
        return new RelaySocket(handshake);
    }

    // --------------------------------------------------------------- HTTP

    private Response healthResponse() {
        try {
            JSONObject body = new JSONObject();
            body.put("ok", true);
            synchronized (rooms) {
                body.put("rooms", rooms.size());
            }
            body.put("uptimeSeconds", (System.currentTimeMillis() - startedAt) / 1000);
            JSONArray addresses = new JSONArray();
            for (String address : lanAddresses()) {
                addresses.put(address);
            }
            body.put("addresses", addresses);
            return jsonResponse(body);
        } catch (JSONException error) {
            return textResponse(Status.INTERNAL_ERROR, "health unavailable");
        }
    }

    private Response roomsResponse() {
        try {
            JSONArray list = new JSONArray();
            synchronized (rooms) {
                for (Room room : rooms.values()) {
                    JSONObject entry = new JSONObject();
                    entry.put("code", room.code);
                    entry.put("hostOnline", room.host != null && room.host.isOpen());
                    entry.put("clients", room.clients.size());
                    list.put(entry);
                }
            }
            JSONObject body = new JSONObject();
            body.put("rooms", list);
            return jsonResponse(body);
        } catch (JSONException error) {
            return textResponse(Status.INTERNAL_ERROR, "rooms unavailable");
        }
    }

    private Response assetResponse(String uri) {
        String path = uri.startsWith("/") ? uri.substring(1) : uri;
        if (path.isEmpty() || path.endsWith("/")) {
            path += INDEX;
        }
        if (path.contains("..")) {
            return textResponse(Status.FORBIDDEN, "Forbidden");
        }
        try {
            byte[] body = readAsset(path);
            Response response = NanoHTTPD.newFixedLengthResponse(
                Status.OK,
                mimeType(path),
                new ByteArrayInputStream(body),
                body.length
            );
            response.addHeader("Access-Control-Allow-Origin", "*");
            response.addHeader(
                "Cache-Control",
                path.startsWith("assets/") ? "public, max-age=31536000, immutable" : "no-cache"
            );
            return response;
        } catch (IOException missing) {
            if (path.contains(".")) {
                return textResponse(Status.NOT_FOUND, "Not found");
            }
            try {
                byte[] body = readAsset(INDEX);
                Response response = NanoHTTPD.newFixedLengthResponse(
                    Status.OK,
                    "text/html; charset=utf-8",
                    new ByteArrayInputStream(body),
                    body.length
                );
                response.addHeader("Cache-Control", "no-cache");
                return response;
            } catch (IOException error) {
                return textResponse(
                    Status.NOT_FOUND,
                    "App assets not found. Run `npx cap sync android` and rebuild."
                );
            }
        }
    }

    private byte[] readAsset(String path) throws IOException {
        InputStream input = assets.open(path);
        try {
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int read;
            while ((read = input.read(buffer)) != -1) {
                output.write(buffer, 0, read);
            }
            return output.toByteArray();
        } finally {
            input.close();
        }
    }

    private Response jsonResponse(JSONObject body) {
        byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
        Response response = NanoHTTPD.newFixedLengthResponse(
            Status.OK,
            "application/json; charset=utf-8",
            new ByteArrayInputStream(bytes),
            bytes.length
        );
        response.addHeader("Access-Control-Allow-Origin", "*");
        response.addHeader("Cache-Control", "no-store");
        return response;
    }

    private Response textResponse(Status status, String text) {
        return NanoHTTPD.newFixedLengthResponse(status, "text/plain; charset=utf-8", text);
    }

    private static String mimeType(String path) {
        String lower = path.toLowerCase(Locale.US);
        if (lower.endsWith(".html")) return "text/html; charset=utf-8";
        if (lower.endsWith(".js")) return "text/javascript; charset=utf-8";
        if (lower.endsWith(".css")) return "text/css; charset=utf-8";
        if (lower.endsWith(".json")) return "application/json; charset=utf-8";
        if (lower.endsWith(".webmanifest")) return "application/manifest+json";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".ico")) return "image/x-icon";
        if (lower.endsWith(".woff2")) return "font/woff2";
        if (lower.endsWith(".woff")) return "font/woff";
        if (lower.endsWith(".txt")) return "text/plain; charset=utf-8";
        return "application/octet-stream";
    }

    // ---------------------------------------------------------- WebSocket

    private void handleMessage(RelaySocket socket, String raw) {
        try {
            JSONObject frame = new JSONObject(raw);
            String kind = frame.optString("k", "");
            if ("join".equals(kind)) {
                handleJoin(socket, frame);
                return;
            }
            if (!"msg".equals(kind)) {
                return;
            }
            Identity identity = socket.identity;
            JSONObject message = frame.optJSONObject("msg");
            if (identity == null || message == null) {
                return;
            }
            JSONObject envelope = new JSONObject();
            envelope.put("k", "msg");
            envelope.put("from", identity.id);
            envelope.put("msg", message);
            String target = frame.optString("to", "all");

            synchronized (rooms) {
                Room room = rooms.get(identity.room);
                if (room == null) {
                    return;
                }
                if ("host".equals(target)) {
                    send(room.host, envelope);
                } else if ("all".equals(target)) {
                    if ("host".equals(identity.role)) {
                        for (RelaySocket client : room.clients.values()) {
                            send(client, envelope);
                        }
                    } else {
                        send(room.host, envelope);
                        for (Map.Entry<String, RelaySocket> entry : room.clients.entrySet()) {
                            if (!entry.getKey().equals(identity.id)) {
                                send(entry.getValue(), envelope);
                            }
                        }
                    }
                } else {
                    send(room.clients.get(target), envelope);
                }
            }
        } catch (JSONException ignored) {
            // Ignore malformed frames, like the Node relay does.
        }
    }

    private void handleJoin(RelaySocket socket, JSONObject frame) throws JSONException {
        String code = normaliseCode(frame.optString("room", ""));
        if (code.isEmpty()) {
            sendError(socket, "Room code required");
            return;
        }
        String role = "host".equals(frame.optString("role")) ? "host" : "client";
        String id = frame.optString("clientId", "");
        if (id.isEmpty()) {
            id = "cli_" + UUID.randomUUID().toString().substring(0, 8);
        }
        String name = frame.optString("name", "Bandmate");
        socket.identity = new Identity(code, role, id, name);

        JSONObject joined = new JSONObject();
        joined.put("k", "joined");
        joined.put("room", code);

        synchronized (rooms) {
            Room room = rooms.get(code);
            if (room == null) {
                room = new Room(code);
                rooms.put(code, room);
            }
            if ("host".equals(role)) {
                room.host = socket;
                // Clients may have joined before the host: replay their hellos.
                for (Map.Entry<String, RelaySocket> entry : room.clients.entrySet()) {
                    RelaySocket client = entry.getValue();
                    JSONObject hello = new JSONObject();
                    hello.put("type", "hello");
                    hello.put("clientId", entry.getKey());
                    hello.put("name", client.identity != null ? client.identity.name : "Bandmate");
                    JSONObject envelope = new JSONObject();
                    envelope.put("k", "msg");
                    envelope.put("from", entry.getKey());
                    envelope.put("msg", hello);
                    send(socket, envelope);
                }
            } else {
                room.clients.put(id, socket);
            }
            joined.put("hostOnline", room.host != null && room.host.isOpen());
        }
        send(socket, joined);
    }

    private void handleClose(RelaySocket socket) {
        Identity identity = socket.identity;
        if (identity == null) {
            return;
        }
        try {
            synchronized (rooms) {
                Room room = rooms.get(identity.room);
                if (room == null) {
                    return;
                }
                if ("host".equals(identity.role)) {
                    if (room.host == socket) {
                        room.host = null;
                        JSONObject frame = relayEnvelope("host-gone", null);
                        for (RelaySocket client : room.clients.values()) {
                            send(client, frame);
                        }
                    }
                } else {
                    room.clients.remove(identity.id);
                    send(room.host, relayEnvelope("bye", identity.id));
                }
                if (room.host == null && room.clients.isEmpty()) {
                    rooms.remove(identity.room);
                }
            }
        } catch (JSONException ignored) {
            // A close must never take the relay down.
        }
    }

    private JSONObject relayEnvelope(String type, String clientId) throws JSONException {
        JSONObject message = new JSONObject();
        message.put("type", type);
        if (clientId != null) {
            message.put("clientId", clientId);
        }
        JSONObject envelope = new JSONObject();
        envelope.put("k", "msg");
        envelope.put("from", "relay");
        envelope.put("msg", message);
        return envelope;
    }

    private void sendError(RelaySocket socket, String message) {
        try {
            JSONObject frame = new JSONObject();
            frame.put("k", "error");
            frame.put("message", message);
            send(socket, frame);
        } catch (JSONException ignored) {
            // Nothing useful to do.
        }
    }

    private void send(RelaySocket socket, JSONObject frame) {
        if (socket == null || !socket.isOpen()) {
            return;
        }
        try {
            socket.send(frame.toString());
        } catch (IOException ignored) {
            // The close handler cleans the room up.
        }
    }

    // --------------------------------------------------------------- LAN

    /** Public IPv4 addresses a phone on the hotspot/LAN can reach. */
    public static List<String> lanAddresses() {
        Set<String> found = new LinkedHashSet<>();
        try {
            Enumeration<NetworkInterface> interfaces = NetworkInterface.getNetworkInterfaces();
            while (interfaces != null && interfaces.hasMoreElements()) {
                NetworkInterface network = interfaces.nextElement();
                if (!network.isUp() || network.isLoopback() || isIgnoredInterface(network.getName())) {
                    continue;
                }
                for (InterfaceAddress address : network.getInterfaceAddresses()) {
                    InetAddress ip = address.getAddress();
                    if (ip instanceof Inet4Address && !ip.isLoopbackAddress() && !ip.isLinkLocalAddress()) {
                        found.add(ip.getHostAddress());
                    }
                }
            }
        } catch (Exception ignored) {
            // No network interfaces is a valid state; the UI asks for a hotspot.
        }
        List<String> addresses = new ArrayList<>(found);
        Collections.sort(addresses, (a, b) -> addressScore(b) - addressScore(a));
        return addresses;
    }

    private static boolean isIgnoredInterface(String name) {
        if (name == null) {
            return false;
        }
        String lower = name.toLowerCase(Locale.US);
        return lower.startsWith("tun")
            || lower.startsWith("ppp")
            || lower.startsWith("rmnet")
            || lower.startsWith("utun")
            || lower.startsWith("ipsec")
            || lower.startsWith("docker")
            || lower.startsWith("veth")
            || lower.startsWith("virbr")
            || lower.startsWith("vethernet")
            || lower.startsWith("vmware")
            || lower.startsWith("virtualbox");
    }

    private static int addressScore(String ip) {
        if (ip.startsWith("192.168.")) return 40;
        if (ip.startsWith("10.")) return 30;
        if (ip.matches("^172\\.(1[6-9]|2[0-9]|3[01])\\..*")) return 20;
        return 10;
    }

    private static String normaliseCode(String value) {
        String code = value == null
            ? ""
            : value.toUpperCase(Locale.US).replaceAll("[^A-Z0-9]", "");
        return code.length() > 6 ? code.substring(0, 6) : code;
    }

    // ------------------------------------------------------------- types

    private static final class Identity {
        final String room;
        final String role;
        final String id;
        final String name;

        Identity(String room, String role, String id, String name) {
            this.room = room;
            this.role = role;
            this.id = id;
            this.name = name;
        }
    }

    private final class Room {
        final String code;
        RelaySocket host;
        final Map<String, RelaySocket> clients = new LinkedHashMap<>();

        Room(String code) {
            this.code = code;
        }
    }

    private final class RelaySocket extends WebSocket {
        Identity identity;

        RelaySocket(IHTTPSession handshake) {
            super(handshake);
        }

        @Override
        protected void onOpen() {}

        @Override
        protected void onClose(CloseCode code, String reason, boolean initiatedByRemote) {
            handleClose(this);
        }

        @Override
        protected void onMessage(WebSocketFrame message) {
            handleMessage(this, message.getTextPayload());
        }

        @Override
        protected void onPong(WebSocketFrame pong) {}

        @Override
        protected void onException(IOException exception) {}
    }
}
