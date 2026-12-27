package com.rivalascent.game;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.RouteInfo;

import java.io.IOException;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.Locale;
import java.util.Objects;
import java.util.Set;

/** Only direct IPv4 neighbours. Never resolve a hostname or use the default data network. */
final class Hotspot {
    static final int PORT = 43672, DISCOVERY = PORT + 1;
    final InetAddress local;
    final InetSocketAddress gateway;
    private final Network wifi;
    final Neighbours lan;

    private Hotspot(InetAddress local, int prefix, Network wifi, InetAddress remote) {
        this.local = local;
        lan = new Neighbours(local, prefix);
        this.wifi = wifi;
        gateway = lan.accepts(remote) ? new InetSocketAddress(remote, PORT) : null;
    }

    boolean same(Hotspot other) {
        return other != null && local.equals(other.local) && lan.mask == other.lan.mask
            && Objects.equals(wifi, other.wifi) && Objects.equals(gateway, other.gateway);
    }

    String gatewayName() {
        return wifi == null ? "ap" : gateway == null ? "-" : gateway.getAddress().getHostAddress();
    }

    boolean accepts(InetAddress other) {
        return lan.accepts(other);
    }

    void bind(DatagramSocket socket, int port) throws IOException {
        socket.bind(new InetSocketAddress(local, port));
        if (wifi != null) wifi.bindSocket(socket);
    }

    // Broadcast is optional. Keep the game socket bound to the exact local IP.
    DatagramSocket listener() {
        DatagramSocket socket = null;
        try {
            socket = new DatagramSocket(DISCOVERY);
            if (wifi != null) wifi.bindSocket(socket);
            socket.setSoTimeout(2);
            return socket;
        } catch (IOException | RuntimeException unavailable) {
            if (socket != null) socket.close();
            return null;
        }
    }

    private static InetAddress numeric(String address) throws IOException {
        if (!address.matches("[0-9]{1,3}(\\.[0-9]{1,3}){3}")) return null;
        String[] parts = address.split("\\.");
        byte[] bytes = new byte[4];
        for (int i = 0; i < 4; i++) {
            int n = Integer.parseInt(parts[i]);
            if (n > 255) return null;
            bytes[i] = (byte) n;
        }
        return InetAddress.getByAddress(bytes);
    }

    /** Prefer a tethering downstream even on phones that can also stay on home Wi-Fi. */
    @SuppressWarnings("deprecation")
    static Hotspot find(Context context, String command) throws IOException {
        boolean automatic = command.equals("A"), host = command.equals("H");
        String address = command.substring(1);
        ConnectivityManager cm = context.getSystemService(ConnectivityManager.class);
        Set<String> clients = new HashSet<>();
        boolean wifiFound = false;
        Hotspot station = null;
        for (Network network : cm.getAllNetworks()) {
            NetworkCapabilities caps = cm.getNetworkCapabilities(network);
            if (caps == null || !caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
                    || !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)) continue;
            LinkProperties link = cm.getLinkProperties(network);
            if (link == null) continue;
            clients.add(link.getInterfaceName());
            wifiFound = true;
            InetAddress target = null;
            if (!address.isEmpty()) target = numeric(address);
            else for (RouteInfo route : link.getRoutes()) {
                if (route.isDefaultRoute() && Neighbours.privateAddress(route.getGateway())) {
                    target = route.getGateway();
                    break;
                }
            }
            for (LinkAddress self : link.getLinkAddresses()) {
                int prefix = self.getPrefixLength();
                if (!Neighbours.usable(self.getAddress(), prefix)) continue;
                Hotspot candidate = new Hotspot(self.getAddress(), prefix, network, target);
                if (!automatic && !host && candidate.gateway != null) return candidate;
                if (station == null || station.gateway == null) station = candidate;
            }
        }
        if (!automatic && !host) {
            if (wifiFound) throw new IllegalArgumentException(address.isEmpty() ? "search" : "address");
            return null;
        }

        // A tethering downstream is usually absent from ConnectivityManager. Vendors choose
        // their own interface names. Prefer a dedicated AP over a generic WLAN interface.
        Hotspot fallback = null;
        Enumeration<NetworkInterface> interfaces;
        try {
            interfaces = NetworkInterface.getNetworkInterfaces();
        } catch (IOException | RuntimeException denied) {
            return station;
        }
        while (interfaces != null && interfaces.hasMoreElements()) {
            NetworkInterface net = interfaces.nextElement();
            if (clients.contains(net.getName())) continue;
            String name = net.getName().toLowerCase(Locale.ROOT);
            boolean ap = name.startsWith("ap") || name.startsWith("swlan") || name.startsWith("softap")
                    || name.startsWith("br_") || name.startsWith("wlan_ap");
            if (!ap && !name.startsWith("wlan") && !name.startsWith("wifi")) continue;
            for (InterfaceAddress self : net.getInterfaceAddresses()) {
                int prefix = self.getNetworkPrefixLength();
                if (!Neighbours.usable(self.getAddress(), prefix)) continue;
                Hotspot candidate = new Hotspot(self.getAddress(), prefix, null, null);
                if (ap) return candidate;
                fallback = candidate;
            }
        }
        return fallback != null ? fallback : station;
    }
}

/** Android-independent IPv4 and discovery wire format. */
final class Neighbours {
    private static final int MAGIC = 0x52414401;
    private final InetAddress local;
    final int mask;

    Neighbours(InetAddress local, int prefix) {
        this.local = local;
        mask = -1 << (32 - prefix);
    }

    private static int number(InetAddress address) {
        return java.nio.ByteBuffer.wrap(address.getAddress()).getInt();
    }

    static boolean privateAddress(InetAddress address) {
        return address instanceof Inet4Address && address.isSiteLocalAddress();
    }

    static boolean usable(InetAddress address, int prefix) {
        return privateAddress(address) && prefix >= 8 && prefix <= 31;
    }

    boolean accepts(InetAddress other) {
        if (!privateAddress(other) || other.equals(local)) return false;
        int ip = number(other);
        return (ip & mask) == (number(local) & mask)
                && (mask == -2 || ((ip & ~mask) != 0 && (ip & ~mask) != ~mask));
    }

    private static InetAddress address(int ip) throws IOException {
        return InetAddress.getByAddress(java.nio.ByteBuffer.allocate(4).putInt(ip).array());
    }

    InetAddress broadcast() throws IOException {
        if (mask == -2) return null;
        InetAddress dest = address(number(local) | ~mask);
        return privateAddress(dest) ? dest : null;
    }

    // Only the app version, source address and gateway are advertised. No device identifier.
    byte[] beacon(int version, boolean sharing, InetSocketAddress gateway, boolean reply) {
        return java.nio.ByteBuffer.allocate(17).putInt(MAGIC).putInt(version).putInt(number(local))
                .putInt(sharing ? -1 : gateway == null ? 0 : number(gateway.getAddress()))
                .put((byte) (reply ? 1 : 0)).array();
    }

    String read(java.net.DatagramPacket packet, int version) throws IOException {
        if (packet.getLength() != 17 || !accepts(packet.getAddress())) return null;
        java.nio.ByteBuffer b = java.nio.ByteBuffer.wrap(packet.getData(), packet.getOffset(), 17);
        if (b.getInt() != MAGIC) return null;
        boolean compatible = b.getInt() == version;
        if (b.getInt() != number(packet.getAddress())) return null;
        int gateway = b.getInt(), reply = b.get();
        if (reply < 0 || reply > 1) return null;
        InetAddress router = address(gateway);
        if (gateway != 0 && gateway != -1 && !privateAddress(router)) return null;
        return (gateway == -1 ? "ap" : gateway == 0 ? "-" : router.getHostAddress())
                + (compatible ? ",1" : ",0");
    }
}
