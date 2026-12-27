#!/bin/sh
# Run from the repository root with a JDK. No Android SDK or device required.
set -eu
dir=$(mktemp -d)
trap 'rm -f "$dir"/Neighbours.java "$dir"/Neighbours.class "$dir"/Test.class; rmdir "$dir"' EXIT
{
  echo 'import java.io.IOException; import java.net.*;'
  sed -n '/^final class Neighbours {/,$p' android/app/src/main/java/com/rivalascent/game/Hotspot.java
  cat <<'JAVA'
class Test {
    static InetAddress ip(String address) throws Exception {
        return InetAddress.getByName(address);
    }

    public static void main(String[] args) throws Exception {
        for (String local : new String[]{"192.168.43.1", "10.42.0.39", "172.31.7.9"}) {
            assert Neighbours.usable(ip(local), 24);
        }
        assert !Neighbours.usable(ip("172.32.0.1"), 24);
        assert !Neighbours.usable(ip("192.168.0.1"), 0);
        assert !Neighbours.usable(ip("192.168.0.1"), 32);
        Neighbours lan = new Neighbours(ip("10.9.6.13"), 23);
        assert lan.broadcast().equals(ip("10.9.7.255"));
        for (String bad : new String[]{"10.9.6.13", "10.9.6.0", "10.9.7.255", "10.9.8.1",
                                      "127.0.0.1", "8.8.8.8", "169.254.11.2", "::1"}) {
            assert !lan.accepts(ip(bad)) : bad;
        }
        Neighbours small = new Neighbours(ip("172.16.8.12"), 31);
        assert small.accepts(ip("172.16.8.13")) && small.broadcast() == null;
        assert !small.accepts(ip("172.16.8.14"));
        InetAddress ap = ip("10.9.7.1");
        Neighbours host = new Neighbours(ap, 23);
        byte[] hello = lan.beacon(9, false, new InetSocketAddress(ap, 43672), false);
        DatagramPacket packet = new DatagramPacket(hello, hello.length, ip("10.9.6.13"), 43672);
        assert host.read(packet, 9).equals("10.9.7.1,1");
        assert host.read(packet, 8).equals("10.9.7.1,0");
        byte[] reply = host.beacon(9, true, null, true);
        assert lan.read(new DatagramPacket(reply, reply.length, ap, 43672), 9).equals("ap,1");
        packet.setAddress(ip("10.9.6.12"));
        assert host.read(packet, 9) == null;
        packet.setAddress(ip("10.9.6.13"));
        packet.setLength(16);
        assert host.read(packet, 9) == null;
        packet.setLength(17);
        hello[16] = 2;
        assert host.read(packet, 9) == null;
        hello[16] = 0;
        hello[0] ^= 1;
        assert host.read(packet, 9) == null;
        System.out.println("Private routes, discovery, versions and malformed beacons passed");
    }
}
JAVA
} > "$dir/Neighbours.java"
javac -d "$dir" "$dir/Neighbours.java"
java -ea -cp "$dir" Test
