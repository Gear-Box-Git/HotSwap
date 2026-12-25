package main

import (
	"encoding/json"
	"fmt"
	"net"
	"net/netip"
	"sort"
	"time"
)

// Finding games: the searcher broadcasts one small question and hosts answer it
// directly. Nothing is sent unless a player is hosting or looking.
const (
	beaconPort = 47800 // UDP
	beaconApp  = "hotswap"
	beaconAsk  = "hotswap?"
)

type beaconReply struct {
	App   string `json:"app"`
	Name  string `json:"name"`
	Port  int    `json:"port"`
	Build string `json:"build"`
}

type found struct {
	Name    string `json:"name"`
	Address string `json:"address"`
	Same    bool   `json:"same"` // same version of the game
}

// answerSearches returns nil if the port is taken; joining by address still works.
func answerSearches(me beaconReply) net.PacketConn {
	conn, err := net.ListenPacket("udp4", fmt.Sprintf(":%d", beaconPort))
	if err != nil {
		return nil
	}
	answer, _ := json.Marshal(me)
	go func() {
		buf := make([]byte, 64)
		for {
			n, from, err := conn.ReadFrom(buf)
			if err != nil {
				if ne, ok := err.(net.Error); ok && ne.Timeout() {
					continue
				}
				if isClosed(err) {
					return
				}
				time.Sleep(50 * time.Millisecond) // Windows reports other people's ICMP errors here
				continue
			}
			if string(buf[:n]) == beaconAsk {
				conn.WriteTo(answer, from)
			}
		}
	}()
	return conn
}

func (s *server) find(wait time.Duration) []found {
	out := []found{}
	conn, err := net.ListenPacket("udp4", ":0")
	if err != nil {
		return out
	}
	defer conn.Close()
	targets := append(broadcastAddresses(), net.IPv4bcast, net.IPv4(127, 0, 0, 1))
	for _, ip := range targets {
		conn.WriteTo([]byte(beaconAsk), &net.UDPAddr{IP: ip, Port: beaconPort})
	}
	conn.SetReadDeadline(time.Now().Add(wait))
	seen := map[string]bool{}
	mine := map[string]bool{}
	for _, a := range localAddresses() {
		mine[a] = true
	}
	buf := make([]byte, 512)
	for {
		n, from, err := conn.ReadFrom(buf)
		if err != nil {
			if ne, ok := err.(net.Error); (ok && ne.Timeout()) || isClosed(err) {
				break
			}
			continue
		}
		var b beaconReply
		if json.Unmarshal(buf[:n], &b) != nil || b.App != beaconApp || b.Port < 1024 || b.Port > 65535 {
			continue
		}
		ip := from.(*net.UDPAddr).IP.String()
		if mine[ip] {
			ip = "127.0.0.1" // a second copy on this PC, heard twice
		}
		addr := fmt.Sprintf("%s:%d", ip, b.Port)
		if seen[addr] {
			continue
		}
		seen[addr] = true
		if r := []rune(b.Name); len(r) > 40 {
			b.Name = string(r[:40])
		}
		out = append(out, found{Name: b.Name, Address: addr, Same: b.Build == s.build})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out
}

func eachIPv4(fn func(ip net.IP, mask net.IPMask)) {
	ifs, _ := net.Interfaces()
	for _, i := range ifs {
		if i.Flags&net.FlagUp == 0 || i.Flags&net.FlagLoopback != 0 {
			continue
		}
		addrs, _ := i.Addrs()
		for _, a := range addrs {
			if n, ok := a.(*net.IPNet); ok && n.IP.To4() != nil && len(n.Mask) == 4 {
				fn(n.IP.To4(), n.Mask)
			}
		}
	}
}

func broadcastAddresses() (out []net.IP) {
	eachIPv4(func(ip net.IP, mask net.IPMask) {
		b := make(net.IP, 4)
		for i := range b {
			b[i] = ip[i] | ^mask[i]
		}
		out = append(out, b)
	})
	return out
}

// localAddresses lists this PC's addresses, the one that reaches the router first.
func localAddresses() []string {
	first := ""
	// Dialling UDP sends nothing; it only asks the system which way it would go.
	if c, err := net.Dial("udp4", "192.0.2.1:9"); err == nil {
		first = c.LocalAddr().(*net.UDPAddr).IP.String()
		c.Close()
	}
	out, rest := []string{}, []string{}
	if ip := net.ParseIP(first); ip != nil && !ip.IsUnspecified() && !ip.IsLoopback() {
		out = append(out, first)
	}
	eachIPv4(func(ip net.IP, _ net.IPMask) {
		a, _ := netip.AddrFromSlice(ip)
		if ip.String() != first && !a.IsLinkLocalUnicast() {
			rest = append(rest, ip.String())
		}
	})
	return append(out, rest...)
}
