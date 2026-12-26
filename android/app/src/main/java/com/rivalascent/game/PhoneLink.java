package com.rivalascent.game;

import android.content.Context;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Base64;
import android.webkit.WebView;

import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import java.io.IOException;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.SocketAddress;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Main-thread WebView endpoint. The worker owns all socket and protocol state. */
final class PhoneLink {
    private final Context context;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private Session active;
    private boolean paused;

    PhoneLink(WebView web, String origin) {
        context = web.getContext().getApplicationContext();
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return;
        WebViewCompat.addWebMessageListener(web, "rivalLink", Collections.singleton(origin),
                (view, message, source, mainFrame, reply) -> {
                    if (!mainFrame || message.getType() != WebMessageCompat.TYPE_STRING) return;
                    String command = message.getData();
                    if (command == null || command.isEmpty() || command.length() > Peer.MAX_MESSAGE + 1) return;
                    if (command.equals("X")) leave();
                    else if (command.equals("H") || (command.startsWith("J") && command.length() <= 16)) {
                        leave();
                        if (worker.isShutdown()) return;
                        active = new Session(reply, command);
                        worker.execute(active);
                    } else if (active != null && (command.startsWith("S")
                            || (command.startsWith("F") && command.length() <= 685))) {
                        if (!active.outgoing.offer(command)) active.overflow = true;
                    }
                });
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
        final ArrayBlockingQueue<String> outgoing = new ArrayBlockingQueue<>(128);
        final JavaScriptReplyProxy reply;
        final String command;
        volatile boolean stop, overflow, background = paused;
        private DatagramSocket socket;
        private WifiManager.WifiLock lock;

        Session(JavaScriptReplyProxy reply, String command) {
            this.reply = reply;
            this.command = command;
        }

        @Override public void event(String event) {
            ui.post(() -> {
                if (active != this) return;
                reply.postMessage(event);
                if (event.startsWith("L")) active = null;
            });
        }

        @Override public void data(boolean fast, byte[] bytes) {
            event(fast ? "F" + Base64.encodeToString(bytes, Base64.NO_WRAP)
                       : "S" + new String(bytes, StandardCharsets.UTF_8));
        }

        @Override public void send(SocketAddress to, byte[] bytes) throws IOException {
            socket.send(new DatagramPacket(bytes, bytes.length, to));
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

        @Override public void run() {
            if (stop) return;
            boolean host = command.equals("H");
            try (DatagramSocket udp = new DatagramSocket(null)) {
                socket = udp;
                Hotspot route = Hotspot.find(context, host, command.substring(1));
                if (route == null) {
                    event(host ? "Lhotspot" : "Lwifi");
                    return;
                }
                route.bind(udp);
                udp.setSoTimeout(8);
                if (host) event("W" + route.local.getHostAddress());
                Peer peer = new Peer(BuildConfig.VERSION_CODE, route.gateway, this, SystemClock.elapsedRealtime());
                // One extra byte makes oversized, truncated UDP packets distinguishable.
                byte[] buf = new byte[Peer.MAX_PACKET + 1];
                DatagramPacket packet = new DatagramPacket(buf, buf.length);
                boolean asleep = false;
                if (!host) latency(true);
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
                        if (!host) latency(!asleep);
                    }
                    String request;
                    while ((request = outgoing.poll()) != null) {
                        boolean fast = request.charAt(0) == 'F';
                        String payload = request.substring(1);
                        peer.send(fast, fast ? Base64.decode(payload, Base64.NO_WRAP)
                                             : payload.getBytes(StandardCharsets.UTF_8));
                    }
                    peer.tick(now);
                    if (peer.finished()) break;
                    packet.setLength(buf.length);
                    try {
                        udp.receive(packet);
                    } catch (SocketTimeoutException tick) {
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
                latency(false);
            }
        }
    }
}
