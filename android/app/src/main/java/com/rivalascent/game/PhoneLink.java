package com.rivalascent.game;

import android.content.Context;
import android.content.Intent;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Base64;
import android.util.Log;
import android.webkit.WebView;

import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import java.io.IOException;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.SocketAddress;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Main-thread WebView endpoint. The worker owns all socket and protocol state. */
final class PhoneLink {
    private final Context context;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final boolean binary = WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_ARRAY_BUFFER);
    private Session active;
    private boolean paused;

    PhoneLink(WebView web, String origin) {
        context = web.getContext().getApplicationContext();
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return;
        WebViewCompat.addWebMessageListener(web, "rivalLink", Collections.singleton(origin),
                (view, message, source, mainFrame, reply) -> {
                    if (!mainFrame) return;
                    if (binary && message.getType() == WebMessageCompat.TYPE_ARRAY_BUFFER) {
                        if (active == null || active.rebinding) return;
                        byte[] bytes = message.getArrayBuffer();
                        if (bytes.length <= 512 && !active.outgoing.offer(bytes)) active.overflow = true;
                        return;
                    }
                    if (message.getType() != WebMessageCompat.TYPE_STRING) return;
                    String command = message.getData();
                    if (command == null || command.isEmpty() || command.length() > Peer.MAX_MESSAGE + 1) return;
                    if (command.equals("X")) leave();
                    else if (command.equals("Th") || command.equals("Tw")) {
                        if (!settings(view.getContext(), command.equals("Th"))) reply.postMessage("T");
                    } else if (command.startsWith("K") && command.length() <= 17) {
                        if (active != null && active.command.equals("A")) active.choice = command;
                    } else if (command.equals("A") || command.equals("H")
                            || (command.startsWith("J") && command.length() <= 16)) {
                        leave();
                        if (worker.isShutdown()) return;
                        active = new Session(reply, command);
                        worker.execute(active);
                    } else if (active != null && (command.startsWith("S")
                            || (command.startsWith("F") && command.length() <= 685))) {
                        if (active.rebinding && command.startsWith("F")) return;
                        if (!active.outgoing.offer(command)) active.overflow = true;
                    }
                });
    }

    private boolean settings(Context activity, boolean hotspot) {
        Intent wireless = new Intent(Settings.ACTION_WIRELESS_SETTINGS);
        Intent general = new Intent(Settings.ACTION_SETTINGS);
        Intent[] pages = hotspot ? new Intent[] {
                new Intent("android.settings.TETHER_SETTINGS"),
                new Intent().setClassName("com.android.settings", "com.android.settings.Settings$TetherSettingsActivity"),
                new Intent().setClassName("com.android.settings", "com.android.settings.TetherSettings"),
                wireless, general
        } : new Intent[] {new Intent(Settings.ACTION_WIFI_SETTINGS), wireless, general};
        for (Intent page : pages) {
            try {
                activity.startActivity(page);
                return true;
            } catch (RuntimeException unsupported) {
                // Some vendors omit the shortcut or restrict it to system apps.
            }
        }
        return false;
    }

    void pause(boolean value) {
        paused = value;
        if (active != null) active.background = value;
    }

    void leave() {
        if (active != null) active.stop = true;
        active = null;
    }

    void destroy() {
        leave();
        worker.shutdown();
    }

    private final class Session implements Peer.Output, Runnable {
        // Byte arrays are fast inputs. Keep commands and inputs in arrival order.
        final ArrayBlockingQueue<Object> outgoing = new ArrayBlockingQueue<>(128);
        final JavaScriptReplyProxy reply;
        final String command;
        volatile boolean stop, overflow, rebinding, background = paused;
        volatile String choice;
        private DatagramSocket socket;
        private WifiManager.WifiLock lock;
        private boolean connected;
        private long brokenSince, checkRadio;
        private long lastInput, reportAt, previousGap, longestGap;
        private int inputs, bursts;

        Session(JavaScriptReplyProxy reply, String command) {
            this.reply = reply;
            this.command = command;
        }

        @Override public void event(String event) {
            if (event.equals("C")) connected = true;
            if (connected && (event.startsWith("R") || event.equals("C")))
                checkRadio = SystemClock.elapsedRealtime() + 3000;
            ui.post(() -> {
                if (active != this) return;
                reply.postMessage(binary && event.equals("C") ? "Cb" : event);
                if (event.startsWith("L")) active = null;
            });
        }

        @Override public void data(boolean fast, byte[] bytes) {
            long now = SystemClock.elapsedRealtime();
            checkRadio = now + 3000;
            if (BuildConfig.DEBUG && fast) measureArrival(now);
            if (fast && binary) {
                ui.post(() -> { if (active == this) reply.postMessage(bytes); });
                return;
            }
            event(fast ? "F" + Base64.encodeToString(bytes, Base64.NO_WRAP)
                       : "S" + new String(bytes, StandardCharsets.UTF_8));
        }

        // Measure at the socket, before WebView scheduling. A gap followed by
        // back-to-back inputs can indicate radio batching or a busy receiver.
        private void measureArrival(long now) {
            long gap = now - lastInput;
            if (lastInput == 0 || gap >= 1000) {
                reportAt = now + 5000;
                inputs = bursts = 0;
                previousGap = longestGap = 0;
            } else {
                if (previousGap >= 40 && gap <= 2) bursts++;
                previousGap = gap;
                longestGap = Math.max(longestGap, gap);
            }
            lastInput = now;
            inputs++;
            if (now >= reportAt) {
                Log.d("RivalWifi", "lock=" + (lock != null && lock.isHeld()) + " inputs=" + inputs
                        + " longestMs=" + longestGap + " bursts=" + bursts);
                inputs = bursts = 0;
                longestGap = 0;
                reportAt = now + 5000;
            }
        }

        @Override public void send(SocketAddress to, byte[] bytes) throws IOException {
            try {
                socket.send(new DatagramPacket(bytes, bytes.length, to));
            } catch (IOException transientFailure) {
                if (!connected || stop) throw transientFailure;
                // Let Peer keep the ordered queue and retry it after a short radio outage.
                if (brokenSince == 0) brokenSince = SystemClock.elapsedRealtime();
            }
        }

        private void latency(boolean enable) {
            if (Build.VERSION.SDK_INT < 29) return;
            try {
                if (enable && lock == null) {
                    WifiManager manager = context.getSystemService(WifiManager.class);
                    if (manager == null) return;
                    lock = manager.createWifiLock(WifiManager.WIFI_MODE_FULL_LOW_LATENCY, "RivalAscent:match");
                    lock.acquire();
                } else if (!enable && lock != null && lock.isHeld()) lock.release();
                else if (enable && !lock.isHeld()) lock.acquire();
            } catch (RuntimeException ignored) {
                // Optional hint, not required for play.
            }
        }

        private final class Found {
            final InetAddress address;
            final String details;
            long seen;
            Found(InetAddress address, String details, long now) {
                this.address = address;
                this.details = details;
                seen = now;
            }
        }

        private final Map<String, Found> nearby = new LinkedHashMap<>();
        private String published = "";

        private void publish(Hotspot route) {
            StringBuilder list = new StringBuilder("N").append(route.local.getHostAddress())
                    .append(',').append(route.gatewayName());
            for (Map.Entry<String, Found> entry : nearby.entrySet()) {
                list.append(';').append(entry.getKey()).append(',').append(entry.getValue().details);
            }
            if (!published.contentEquals(list)) {
                published = list.toString();
                event(published);
            }
        }

        private void announce(InetSocketAddress to, byte[] bytes) {
            if (to == null) return;
            try {
                socket.send(new DatagramPacket(bytes, bytes.length, to));
            } catch (IOException | SecurityException unavailable) {
                // Broadcast and direct gateway checks can fail independently.
            }
        }

        private boolean receive(DatagramSocket from, DatagramPacket packet) throws IOException {
            packet.setLength(packet.getData().length);
            try {
                from.receive(packet);
                return true;
            } catch (SocketTimeoutException tick) {
                return false;
            }
        }

        // Keep announcing through the handshake: the other screen may still be
        // choosing a code. Only the selected neighbour can reach Peer.
        private Peer discover(Hotspot route, DatagramPacket packet) throws IOException {
            int version = Peer.wireVersion(BuildConfig.VERSION_CODE);
            boolean sharing = route.gatewayName().equals("ap");
            byte[] hello = route.lan.beacon(version, sharing, route.gateway, false);
            byte[] reply = route.lan.beacon(version, sharing, route.gateway, true);
            InetAddress broadcast = route.lan.broadcast();
            InetSocketAddress group = broadcast == null ? null : new InetSocketAddress(broadcast, Hotspot.DISCOVERY);
            Peer peer = null;
            Found target = null;
            long nextRoute = 0, nextHello = 0, started = 0;
            publish(route);
            try (DatagramSocket listener = route.listener()) {
                while (!stop && !background) {
                    long now = SystemClock.elapsedRealtime();
                    if (now >= nextRoute) {
                        if (nextRoute != 0 && !route.same(Hotspot.find(context, "A"))) break;
                        nextRoute = now + 1000;
                    }
                    if (now >= nextHello) {
                        nearby.values().removeIf(friend -> now - friend.seen > 3000);
                        if (peer == null) publish(route);
                        announce(route.gateway, hello);
                        announce(group, hello);
                        nextHello = now + 600;
                    }
                    String picked = choice;
                    if (picked != null && (peer == null || now - started > 6000)) {
                        // Keep the player's selection while the other person
                        // reads the code. Refresh the handshake before timeout.
                        if (!picked.startsWith("KJ") && !picked.startsWith("KH")) break;
                        target = nearby.get(picked.substring(2));
                        if (target == null || !target.details.endsWith(",1")) break;
                        InetSocketAddress remote = new InetSocketAddress(target.address, Hotspot.PORT);
                        peer = new Peer(version, picked.startsWith("KH") ? null : remote, this, now);
                        started = now;
                        socket.setSoTimeout(8);
                    }
                    if (peer != null) {
                        peer.tick(now);
                        if (peer.finished()) return null;
                    }

                    boolean groupPacket = false;
                    if (listener != null && !listener.isClosed()) {
                        try { groupPacket = receive(listener, packet); }
                        catch (IOException unavailable) { listener.close(); }
                    }
                    if (!groupPacket && !receive(socket, packet)) continue;
                    if (packet.getPort() != Hotspot.PORT || !route.accepts(packet.getAddress())) continue;
                    long arrived = SystemClock.elapsedRealtime();
                    String details = route.lan.read(packet, version);
                    if (details != null) {
                        String address = packet.getAddress().getHostAddress();
                        Found old = nearby.get(address);
                        if (old != null && old.details.equals(details)) old.seen = arrived;
                        else if (nearby.size() < 16 || old != null) {
                            nearby.put(address, new Found(packet.getAddress(), details, arrived));
                            if (peer == null) publish(route);
                        } else continue;
                        if (packet.getData()[16] == 0)
                            announce(new InetSocketAddress(packet.getAddress(), Hotspot.PORT), reply);
                    } else if (!groupPacket && peer != null && target.address.equals(packet.getAddress())) {
                        peer.receive(packet.getSocketAddress(), packet.getData(), packet.getLength(), arrived);
                        if (connected) return peer;
                        if (peer.finished()) return null;
                    }
                }
            }
            if (!stop) event("Lsearch");
            return null;
        }

        private DatagramSocket open(Hotspot route, int port, int timeout) throws IOException {
            DatagramSocket udp = new DatagramSocket(null);
            try {
                route.bind(udp, port);
                udp.setSoTimeout(timeout);
                return udp;
            } catch (IOException | RuntimeException error) {
                udp.close();
                throw error;
            }
        }

        // Rebind only the same endpoint. A new IP would be a different rival
        // to Peer and must never inherit this match.
        private void recover(Hotspot route, int port) throws IOException {
            rebinding = true;
            socket.close();
            while (!stop && SystemClock.elapsedRealtime() - brokenSince < 6000) {
                SystemClock.sleep(200);
                try {
                    Hotspot current = Hotspot.find(context, command);
                    if (current != null && route.local.equals(current.local) && route.lan.mask == current.lan.mask) {
                        socket = open(current, port, 8);
                        rebinding = false;
                        checkRadio = SystemClock.elapsedRealtime() + 3000;
                        return;
                    }
                } catch (IOException | RuntimeException retry) {
                    // The Wi-Fi network may still be coming up.
                }
            }
            throw new IOException("Network unavailable");
        }

        @Override public void run() {
            if (stop) return;
            boolean host = command.equals("H"), automatic = command.equals("A");
            try {
                Hotspot route = Hotspot.find(context, command);
                if (route == null) {
                    event(host ? "Lhotspot" : "Lwifi");
                    return;
                }
                socket = open(route, host || automatic ? Hotspot.PORT : 0, automatic ? 60 : 8);
                int port = socket.getLocalPort();
                if (host) event("W" + route.local.getHostAddress());
                // One extra byte makes oversized, truncated UDP packets distinguishable.
                byte[] buf = new byte[Peer.MAX_PACKET + 1];
                DatagramPacket packet = new DatagramPacket(buf, buf.length);
                Peer peer = automatic ? discover(route, packet)
                        : new Peer(BuildConfig.VERSION_CODE, host ? null : route.gateway, this, SystemClock.elapsedRealtime());
                if (peer == null) return;
                boolean asleep = false;
                latency(!background);
                while (!peer.finished()) {
                    long now = SystemClock.elapsedRealtime();
                    if (stop || overflow) {
                        peer.close(stop ? null : "lost");
                        break;
                    }
                    if (asleep != background) {
                        if (asleep) peer.tick(now); // grace may have expired while the OS suspended us
                        asleep = background;
                        peer.pause(asleep, now);
                        latency(!asleep);
                    }
                    Object item;
                    while ((item = outgoing.poll()) != null) {
                        if (item instanceof byte[]) {
                            peer.send(true, (byte[]) item);
                            continue;
                        }
                        String request = (String) item;
                        boolean fast = request.charAt(0) == 'F';
                        String payload = request.substring(1);
                        peer.send(fast, fast ? Base64.decode(payload, Base64.NO_WRAP)
                                             : payload.getBytes(StandardCharsets.UTF_8));
                    }
                    peer.tick(now);
                    if (peer.finished()) break;
                    // A removed Android Network can also leave a silent UDP
                    // socket. Try the same IP and port before Peer times out.
                    if (connected && !asleep && now >= checkRadio && brokenSince == 0) brokenSince = now;
                    if (brokenSince != 0) {
                        recover(route, port);
                        brokenSince = 0;
                    }
                    try {
                        if (!receive(socket, packet)) continue;
                    } catch (IOException transientFailure) {
                        if (!connected) throw transientFailure;
                        brokenSince = SystemClock.elapsedRealtime();
                        continue;
                    }
                    if (route.accepts(packet.getAddress()))
                        peer.receive(packet.getSocketAddress(), buf, packet.getLength(), SystemClock.elapsedRealtime());
                }
            } catch (IllegalArgumentException invalid) {
                event("L" + ("search".equals(invalid.getMessage()) ? "search" : "address"));
            } catch (IOException | RuntimeException error) {
                event("Llost");
            } finally {
                if (socket != null) socket.close();
                latency(false);
            }
        }
    }
}
