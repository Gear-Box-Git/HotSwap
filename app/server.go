package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io/fs"
	"net"
	"net/http"
	"net/http/httputil"
	"net/netip"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

type server struct {
	files   fs.FS
	build   string // fingerprint of the game files; both players must match
	lanPort int
	room    *room

	mu      sync.Mutex
	hosting *http.Server
	port    int
	beacon  net.PacketConn

	windows  int
	everOpen bool
	changed  time.Time
}

func newServer(files fs.FS, lanPort int) (*server, error) {
	sum := sha256.New()
	err := fs.WalkDir(files, ".", func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		data, err := fs.ReadFile(files, path)
		fmt.Fprintf(sum, "%s %d\n", path, len(data))
		sum.Write(data)
		return err
	})
	if err != nil {
		return nil, err
	}
	return &server{
		files: files, build: hex.EncodeToString(sum.Sum(nil))[:12],
		lanPort: lanPort, room: newRoom(), changed: time.Now(),
	}, nil
}

// localHandler is for this PC's own window, and is only ever bound to loopback.
func (s *server) localHandler() http.Handler {
	mux := http.NewServeMux()
	mux.Handle("/", s.pages("app"))
	mux.HandleFunc("GET /lan/window", s.window)
	mux.HandleFunc("POST /lan/host", s.host)
	mux.HandleFunc("POST /lan/stop", func(w http.ResponseWriter, r *http.Request) { s.stopHosting() })
	mux.HandleFunc("GET /lan/find", func(w http.ResponseWriter, r *http.Request) { reply(w, s.find(700*time.Millisecond)) })
	mux.HandleFunc("GET /lan/ws", func(w http.ResponseWriter, r *http.Request) {
		if peer := r.URL.Query().Get("peer"); peer != "" {
			s.proxy(w, r, peer)
			return
		}
		s.room.serve(w, r, seatHost)
	})
	return guard(mux)
}

// lanHandler is what the other player reaches: the game files and the guest seat.
func (s *server) lanHandler() http.Handler {
	mux := http.NewServeMux()
	mux.Handle("/", s.pages("visitor"))
	mux.HandleFunc("GET /lan/ws", func(w http.ResponseWriter, r *http.Request) { s.room.serve(w, r, seatGuest) })
	return guard(mux)
}

// guard turns away web pages elsewhere that try to talk to the app: the Host
// must be a plain address (which defeats DNS rebinding) and any Origin must match it.
func guard(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		host := r.Host
		if h, _, err := net.SplitHostPort(r.Host); err == nil {
			host = h
		}
		_, err := netip.ParseAddr(strings.Trim(host, "[]"))
		if err != nil && host != "localhost" {
			http.Error(w, "Open Hot Swap by its address", http.StatusForbidden)
			return
		}
		if origin := r.Header.Get("Origin"); origin != "" {
			if u, err := url.Parse(origin); err != nil || u.Host != r.Host {
				http.Error(w, "Wrong origin", http.StatusForbidden)
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

// pages serves the game, telling the page how it was opened.
func (s *server) pages(role string) http.Handler {
	static := http.FileServerFS(s.files)
	index, _ := fs.ReadFile(s.files, "index.html")
	index = bytes.Replace(index, []byte("<html "), []byte(fmt.Sprintf(`<html data-lan="%s" data-build="%s" `, role, s.build)), 1)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		switch {
		case r.URL.Path == "/":
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			w.Write(index)
		case strings.HasSuffix(r.URL.Path, "/"):
			http.NotFound(w, r)
		case strings.HasSuffix(r.URL.Path, ".js"):
			// Windows can map .js to text/plain in its registry, which browsers refuse to run.
			w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
			static.ServeHTTP(w, r)
		case strings.HasSuffix(r.URL.Path, ".css"):
			w.Header().Set("Content-Type", "text/css; charset=utf-8")
			static.ServeHTTP(w, r)
		default:
			static.ServeHTTP(w, r)
		}
	})
}

type hostInfo struct {
	Addresses []string `json:"addresses"`
	Port      int      `json:"port"`
	Name      string   `json:"name"`
}

func (s *server) host(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.hosting == nil {
		ln, err := listenFrom("0.0.0.0", s.lanPort)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		s.port = ln.Addr().(*net.TCPAddr).Port
		s.hosting = newHTTP(s.lanHandler())
		go s.hosting.Serve(ln)
		s.beacon = answerSearches(beaconReply{App: beaconApp, Name: machineName(), Port: s.port, Build: s.build})
	}
	reply(w, hostInfo{Addresses: localAddresses(), Port: s.port, Name: machineName()})
}

func (s *server) stopHosting() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.hosting != nil {
		s.hosting.Close()
		s.hosting = nil
	}
	if s.beacon != nil {
		s.beacon.Close()
		s.beacon = nil
	}
	s.room.kick(seatGuest)
}

// proxy joins somebody else's match. The page only ever talks to its own PC.
func (s *server) proxy(w http.ResponseWriter, r *http.Request, peer string) {
	target, err := parsePeer(peer, s.lanPort)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	(&httputil.ReverseProxy{
		Transport: &http.Transport{DialContext: (&net.Dialer{Timeout: 4 * time.Second}).DialContext},
		Rewrite: func(p *httputil.ProxyRequest) {
			p.Out.URL = &url.URL{Scheme: "http", Host: target, Path: "/lan/ws"}
			p.Out.Host = target
			p.Out.Header.Set("Origin", "http://"+target)
		},
	}).ServeHTTP(w, r)
}

// parsePeer accepts an address on a local network, with or without a port.
func parsePeer(peer string, defaultPort int) (string, error) {
	peer = strings.TrimSuffix(strings.TrimPrefix(strings.TrimSpace(peer), "http://"), "/")
	host, port, err := net.SplitHostPort(peer)
	if err != nil {
		host, port = peer, strconv.Itoa(defaultPort)
	}
	ip, err := netip.ParseAddr(host)
	if err != nil {
		return "", fmt.Errorf("that is not a network address")
	}
	if n, err := strconv.Atoi(port); err != nil || n < 1024 || n > 65535 {
		return "", fmt.Errorf("that port cannot be right")
	}
	// 100.64/10 covers Tailscale and similar private networks.
	if !ip.IsPrivate() && !ip.IsLoopback() && !ip.IsLinkLocalUnicast() && !netip.MustParsePrefix("100.64.0.0/10").Contains(ip) {
		return "", fmt.Errorf("that address is not on a local network")
	}
	return net.JoinHostPort(ip.String(), port), nil
}

// window is a socket the page holds open for as long as it lives, so the app
// knows when to quit whichever browser is showing it.
func (s *server) window(w http.ResponseWriter, r *http.Request) {
	c, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	s.countWindow(1)
	for {
		if _, _, err := c.ReadMessage(); err != nil {
			break
		}
	}
	c.Close()
	s.countWindow(-1)
}

func (s *server) countWindow(by int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.windows += by
	s.everOpen = true
	s.changed = time.Now()
}

// waitForWindow returns once the last window has been gone for `grace` (a reload
// is not a goodbye), or if none ever appeared within `first`.
func (s *server) waitForWindow(first, grace time.Duration) {
	for {
		time.Sleep(500 * time.Millisecond)
		s.mu.Lock()
		gone := s.windows == 0 && ((s.everOpen && time.Since(s.changed) > grace) || (!s.everOpen && time.Since(s.changed) > first))
		s.mu.Unlock()
		if gone {
			return
		}
	}
}

func reply(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(v)
}

func machineName() string {
	name, err := os.Hostname()
	if err != nil || name == "" {
		return "Someone"
	}
	return name
}
