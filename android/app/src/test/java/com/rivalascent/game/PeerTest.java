package com.rivalascent.game;

import java.io.Closeable;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.SocketAddress;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/** Plain JDK loopback test. Control time and delivery without sleeps or a test library. */
public final class PeerTest {
    private static final class End implements Peer.Output, Closeable {
        final DatagramSocket socket = new DatagramSocket(0, InetAddress.getLoopbackAddress());
        final List<byte[]> packets = new ArrayList<>(), messages = new ArrayList<>(), fast = new ArrayList<>();
        final List<String> events = new ArrayList<>();
        final Peer peer;

        End(int version, End host) throws Exception {
            socket.setSoTimeout(1500);
            peer = new Peer(version, host == null ? null : host.socket.getLocalSocketAddress(), this, 0);
        }

        public void close() { socket.close(); }
        public void send(SocketAddress to, byte[] data) { packets.add(data); }
        public void event(String event) { events.add(event); }
        public void data(boolean quick, byte[] data) { (quick ? fast : messages).add(data); }

        void deliver(End target, byte[] data, long now) throws Exception {
            socket.send(new DatagramPacket(data, data.length, target.socket.getLocalSocketAddress()));
            byte[] buf = new byte[Peer.MAX_PACKET + 1];
            DatagramPacket packet = new DatagramPacket(buf, buf.length);
            target.socket.receive(packet);
            target.peer.receive(packet.getSocketAddress(), buf, packet.getLength(), now);
        }

        void flush(End target, long now) throws Exception {
            for (byte[] packet : packets) deliver(target, packet, now);
            packets.clear();
        }
    }

    private static void check(boolean result) {
        if (!result) throw new AssertionError();
    }

    public static void main(String[] args) throws Exception {
        check(Peer.wireVersion(10402) == 10401 && Peer.wireVersion(10403) == 10403);
        for (int host : new int[] {10401, 10402}) {
            try (End h = new End(host, null); End j = new End(host == 10401 ? 10402 : 10401, h)) {
                j.peer.tick(0);
                check(ByteBuffer.wrap(j.packets.get(0)).getInt(4) == ((1 << 24) | 10401));
                j.flush(h, 1);
                h.flush(j, 2);
                j.flush(h, 3);
                h.flush(j, 4);
                check(h.events.contains("C") && j.events.contains("C"));
            }
        }
        try (End h = new End(10400, null); End old = new End(10400, h)) {
            old.peer.tick(0);
            byte[] hello = old.packets.remove(0);
            ByteBuffer.wrap(hello).putInt(4, 10400); // original app-only version
            old.deliver(h, hello, 1);
            check(h.events.contains("Wversion"));
            byte[] reply = h.packets.remove(0);
            check(reply[24] == 5 && ByteBuffer.wrap(reply).getInt(4) != 10400);
        }
        try (End h = new End(1, null); End j = new End(1, h); End outsider = new End(2, h)) {
            outsider.peer.tick(0);
            outsider.flush(h, 1);
            h.flush(outsider, 2);
            check(outsider.events.contains("Lversion") && h.events.contains("Wversion"));

            j.peer.tick(0);
            j.flush(h, 1);
            h.flush(j, 2);
            j.flush(h, 3);
            h.packets.clear(); // lost ACCEPT
            j.peer.tick(300);
            j.flush(h, 301);
            h.flush(j, 302);
            check(h.events.contains("C") && j.events.contains("C"));
            h.peer.tick(310);
            j.peer.tick(310);
            h.flush(j, 315);
            j.flush(h, 320);
            h.flush(j, 325);
            check(h.events.contains("R10"));

            j.peer.send(true, new byte[513]);
            j.peer.send(true, new byte[512]);
            check(j.packets.size() == 1);
            byte[] fast = j.packets.remove(0);
            outsider.deliver(h, fast, 330);
            j.deliver(h, Arrays.copyOf(fast, 5), 330);
            j.deliver(h, Arrays.copyOf(fast, fast.length + 1), 330);
            j.deliver(h, Arrays.copyOf(fast, 2048), 330);
            byte[] damaged = fast.clone();
            damaged[16] ^= 1;
            j.deliver(h, damaged, 330);
            damaged[0] ^= 1;
            j.deliver(h, damaged, 330);
            check(h.fast.isEmpty());
            j.deliver(h, fast, 331);
            check(h.fast.size() == 1);

            j.peer.send(false, new byte[] {1});
            j.peer.send(false, new byte[] {2});
            j.peer.tick(340);
            byte[] first = j.packets.remove(0); // lose first transmission
            byte[] future = first.clone();
            future[future.length - 2] = 2; // sequence 2 before 1
            j.deliver(h, future, 341);
            check(h.messages.isEmpty());
            j.peer.tick(440);
            j.flush(h, 441);
            h.packets.clear(); // lose ACK too
            j.peer.tick(540);
            j.flush(h, 541);
            h.flush(j, 542);
            j.peer.tick(550);
            j.flush(h, 551);
            j.deliver(h, first, 552);
            h.flush(j, 553);
            check(h.messages.size() == 2 && h.messages.get(0)[0] == 1 && h.messages.get(1)[0] == 2);

            byte[] big = new byte[Peer.MAX_MESSAGE];
            big[big.length - 1] = 9;
            h.peer.send(false, big);
            for (int i = 0; i < 64; i++) {
                h.peer.tick(560 + i);
                h.flush(j, 560 + i);
                j.flush(h, 560 + i);
            }
            check(j.messages.size() == 1 && Arrays.equals(j.messages.get(0), big));
            j.peer.pause(true, 700);
            j.peer.tick(700);
            j.flush(h, 701);
            check(h.events.contains("P1"));
            j.peer.pause(false, 800);
            j.peer.tick(800);
            j.flush(h, 801);
            check(h.events.contains("P0"));
            j.peer.close(null);
            j.flush(h, 802);
            check(h.events.contains("Lleft") && h.peer.finished());
        }
        try (End h = new End(1, null); End j = new End(1, h)) {
            j.peer.tick(8001);
            check(j.events.contains("Lsearch"));
            h.peer.pause(true, 1);
            h.peer.tick(15001);
            check(h.events.contains("Lpaused"));
        }
    }
}
