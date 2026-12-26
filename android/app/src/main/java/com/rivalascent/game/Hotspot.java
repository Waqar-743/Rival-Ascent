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
import java.nio.ByteBuffer;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;

/** Only direct IPv4 neighbours. Never resolve a hostname or use the default data network. */
final class Hotspot {
    private static final int PORT = 43672;
    final InetAddress local;
    final InetSocketAddress gateway;
    private final Network wifi;
    private final int mask;

    private Hotspot(InetAddress local, int prefix, Network wifi, InetAddress remote) {
        this.local = local;
        mask = -1 << (32 - prefix);
        this.wifi = wifi;
        gateway = remote == null ? null : new InetSocketAddress(remote, PORT);
    }

    private static int number(InetAddress address) {
        return ByteBuffer.wrap(address.getAddress()).getInt();
    }

    private static boolean privateAddress(InetAddress address) {
        return address instanceof Inet4Address && address.isSiteLocalAddress();
    }

    boolean accepts(InetAddress other) {
        if (!privateAddress(other) || other.equals(local)) return false;
        int ip = number(other);
        return (ip & mask) == (number(local) & mask) && (ip & ~mask) != 0 && (ip & ~mask) != ~mask;
    }

    void bind(DatagramSocket socket) throws IOException {
        socket.bind(new InetSocketAddress(local, wifi == null ? PORT : 0));
        if (wifi != null) wifi.bindSocket(socket);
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

    /** One snapshot per explicit attempt. No scanning, network requests or process-wide binding. */
    @SuppressWarnings("deprecation")
    static Hotspot find(Context context, boolean host, String address) throws IOException {
        ConnectivityManager cm = context.getSystemService(ConnectivityManager.class);
        Set<String> clients = new HashSet<>();
        boolean wifiFound = false;
        for (Network network : cm.getAllNetworks()) {
            NetworkCapabilities caps = cm.getNetworkCapabilities(network);
            if (caps == null || !caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
                    || !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)) continue;
            LinkProperties link = cm.getLinkProperties(network);
            if (link == null) continue;
            clients.add(link.getInterfaceName());
            if (host) continue;
            wifiFound = true;
            InetAddress target = null;
            if (!address.isEmpty()) target = numeric(address);
            else for (RouteInfo route : link.getRoutes()) {
                if (route.isDefaultRoute() && privateAddress(route.getGateway())) {
                    target = route.getGateway();
                    break;
                }
            }
            for (LinkAddress self : link.getLinkAddresses()) {
                int prefix = self.getPrefixLength();
                if (!privateAddress(self.getAddress()) || prefix < 8 || prefix > 30) continue;
                Hotspot candidate = new Hotspot(self.getAddress(), prefix, network, target);
                if (candidate.accepts(target)) return candidate;
            }
        }
        if (!host) {
            if (wifiFound) throw new IllegalArgumentException(address.isEmpty() ? "search" : "address");
            return null;
        }

        // A tethering downstream is usually absent from ConnectivityManager. Vendors choose
        // their own interface names. Prefer a dedicated AP over a generic WLAN interface.
        Hotspot fallback = null;
        for (NetworkInterface net : Collections.list(NetworkInterface.getNetworkInterfaces())) {
            String name = net.getName();
            if (clients.contains(name)) continue;
            boolean ap = name.startsWith("ap") || name.startsWith("swlan") || name.startsWith("softap");
            if (!ap && !name.startsWith("wlan") && !name.startsWith("wifi") && !name.startsWith("br_")) continue;
            for (InterfaceAddress self : net.getInterfaceAddresses()) {
                int prefix = self.getNetworkPrefixLength();
                if (!privateAddress(self.getAddress()) || prefix < 8 || prefix > 30) continue;
                Hotspot candidate = new Hotspot(self.getAddress(), prefix, null, null);
                if (ap) return candidate;
                fallback = candidate;
            }
        }
        return fallback;
    }
}
