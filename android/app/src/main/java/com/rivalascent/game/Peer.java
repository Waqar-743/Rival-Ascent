package com.rivalascent.game;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.SocketAddress;
import java.nio.ByteBuffer;
import java.security.SecureRandom;
import java.util.ArrayDeque;
import java.util.Arrays;

/** One session, driven on the socket thread. Time is monotonic milliseconds. */
final class Peer {
    interface Output {
        void send(SocketAddress to, byte[] packet) throws IOException;
        void event(String event);
        void data(boolean fast, byte[] bytes);
    }

    private static final int MAGIC = 0x52413301;
    // Preserve the handshake so peers with the old input format see VERSION.
    private static final int INPUT_PROTOCOL = 1;
    private static final int HELLO = 1, OFFER = 2, CONFIRM = 3, ACCEPT = 4, VERSION = 5,
            PING = 6, PONG = 7, FAST = 8, MORE = 9, LAST = 10, ACK = 11, BYE = 12;
    // magic, app version, guest nonce, host token, kind, sequence
    private static final int HEADER = 4 + 4 + 8 + 8 + 1 + 4, CHUNK = 1024;
    static final int MAX_PACKET = HEADER + CHUNK, MAX_MESSAGE = 64 * CHUNK;
    private static final int TIMEOUT = 15_000;
    private static final SecureRandom RANDOM = new SecureRandom();

    private final int version;
    private final Output out;
    private final boolean host;
    private SocketAddress peer;
    private long nonce, token, lastSeen, nextBeat, pingTime, retry, localPause, remotePause;
    private int ping, pauseRevision, remoteRevision, sending = 1, expected = 1;
    private boolean connected, done;
    private final ArrayDeque<byte[]> queue = new ArrayDeque<>();
    private final ByteArrayOutputStream partial = new ByteArrayOutputStream();

    // Only these two releases share both the wire format and the fight rules.
    static int wireVersion(int app) {
        return app == 10402 ? 10401 : app;
    }

    Peer(int version, SocketAddress gateway, Output output, long now) {
        this.version = (INPUT_PROTOCOL << 24) | wireVersion(version);
        peer = gateway;
        host = gateway == null;
        out = output;
        lastSeen = now;
        if (!host) nonce = randomId();
    }

    private static long randomId() {
        long id;
        do { id = RANDOM.nextLong(); } while (id == 0);
        return id;
    }

    boolean finished() { return done; }

    private byte[] packet(int kind, int seq, byte[] payload, int offset, int length) {
        ByteBuffer b = ByteBuffer.allocate(HEADER + length);
        b.putInt(MAGIC).putInt(version).putLong(nonce).putLong(token).put((byte) kind).putInt(seq);
        if (length > 0) b.put(payload, offset, length);
        return b.array();
    }

    private void signal(int kind, int seq) throws IOException {
        out.send(peer, packet(kind, seq, null, 0, 0));
    }

    void send(boolean fast, byte[] data) throws IOException {
        if (!connected || done || data.length > (fast ? 512 : MAX_MESSAGE)) return;
        if (fast) {
            out.send(peer, packet(FAST, 0, data, 0, data.length));
            return;
        }
        if (data.length == 0) return;
        if (queue.size() + (data.length + CHUNK - 1) / CHUNK > 128) {
            close("lost");
            return;
        }
        for (int i = 0; i < data.length; i += CHUNK) {
            int n = Math.min(CHUNK, data.length - i);
            queue.add(packet(i + n == data.length ? LAST : MORE, sending++, data, i, n));
        }
    }

    void pause(boolean paused, long now) {
        if (paused == ((pauseRevision & 1) != 0)) return;
        pauseRevision++;
        localPause = now;
        nextBeat = 0;
    }

    void tick(long now) throws IOException {
        if (done) return;
        if (((pauseRevision & 1) != 0 && now - localPause >= TIMEOUT)
                || ((remoteRevision & 1) != 0 && now - remotePause >= TIMEOUT)) {
            close("paused");
            return;
        }
        if (peer == null) return;
        if (!connected && host && now - lastSeen >= 3000) {
            peer = null;
            nonce = token = 0;
            return;
        }
        if (now - lastSeen >= (connected ? TIMEOUT : 8000)) {
            close(connected ? "lost" : "search");
            return;
        }
        if (now >= nextBeat) {
            if (connected) {
                pingTime = now;
                signal(PING, ++ping);
                // Pause state is repeated independently of the ordered data queue.
                signal(STATUS, pauseRevision);
            } else if (!host) signal(token == 0 ? HELLO : CONFIRM, 0);
            nextBeat = now + (connected ? 500 : 300);
        }
        if (!queue.isEmpty() && now >= retry) {
            out.send(peer, queue.element());
            retry = now + 90;
        }
    }

    private static final int STATUS = 13;

    void receive(SocketAddress from, byte[] bytes, int size, long now) throws IOException {
        if (done || size < HEADER || size > MAX_PACKET || size > bytes.length
                || (peer != null && !peer.equals(from))) return;
        ByteBuffer b = ByteBuffer.wrap(bytes, 0, size);
        if (b.getInt() != MAGIC) return;
        int app = b.getInt();
        long guest = b.getLong(), session = b.getLong();
        int kind = b.get(), seq = b.getInt(), n = size - HEADER;
        if (guest == 0 || (nonce != 0 && guest != nonce)) return;
        if (kind <= VERSION && (n != 0 || seq != 0)) return;
        if (host && !connected && kind == HELLO && session == 0) {
            if (peer == null) {
                peer = from;
                nonce = guest;
                lastSeen = now;
                if (app != version) {
                    signal(VERSION, 0);
                    peer = null;
                    nonce = 0;
                    out.event("Wversion");
                    return;
                }
                token = randomId();
            }
            if (app == version) signal(OFFER, 0);
            return;
        }
        if (!host && !connected && kind == VERSION && session == 0 && app != version) {
            close("version");
            return;
        }
        if (app != version || session == 0) return;
        if (!host && !connected && kind == OFFER && token == 0) {
            token = session;
            signal(CONFIRM, 0);
            return;
        }
        if (session != token) return;
        if ((host && kind == CONFIRM) || (!host && kind == ACCEPT)) {
            if (host) signal(ACCEPT, 0);
            if (!connected) {
                connected = true;
                lastSeen = now;
                nextBeat = 0;
                out.event("C");
            }
            return;
        }
        if (!connected) return;
        if (kind == FAST && seq == 0 && n <= 512) {
            out.data(true, Arrays.copyOfRange(bytes, HEADER, size));
        } else if ((kind == MORE && n == CHUNK) || (kind == LAST && n > 0)) {
            if (seq < 1 || seq > expected) return;
            if (seq == expected) {
                if (partial.size() + n > MAX_MESSAGE || (kind == MORE && partial.size() + n == MAX_MESSAGE)) return;
                partial.write(bytes, HEADER, n);
                if (kind == LAST) {
                    out.data(false, partial.toByteArray());
                    partial.reset();
                }
                expected++;
            }
            signal(ACK, seq);
        } else if (n != 0) return;
        else if (kind == ACK && !queue.isEmpty() && seq == sending - queue.size()) {
            queue.remove();
            retry = 0;
        } else if (kind == PING) signal(PONG, seq);
        else if (kind == PONG && seq == ping && pingTime >= 0) {
            out.event("R" + (now - pingTime));
            pingTime = -1;
        } else if (kind == STATUS && seq >= remoteRevision) {
            if (seq != remoteRevision) {
                remoteRevision = seq;
                remotePause = now;
                out.event((seq & 1) != 0 ? "P1" : "P0");
            }
        } else if (kind == BYE && seq == 0) {
            done = true;
            out.event("Lleft");
        } else return;
        lastSeen = now;
    }

    void close(String reason) throws IOException {
        if (done) return;
        done = true;
        if (reason != null) out.event("L" + reason);
        if (connected) for (int i = 0; i < 3; i++) signal(BYE, 0);
    }
}
