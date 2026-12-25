package main

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"

	hotswap "github.com/gear-box-git/hotswap"
)

func start(t *testing.T) (s *server, local, lan *httptest.Server) {
	t.Helper()
	s, err := newServer(hotswap.Files, 47800)
	if err != nil {
		t.Fatal(err)
	}
	local, lan = httptest.NewServer(s.localHandler()), httptest.NewServer(s.lanHandler())
	t.Cleanup(func() { local.Close(); lan.Close() })
	return s, local, lan
}

func dial(t *testing.T, base, path string) *websocket.Conn {
	t.Helper()
	c, res, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(base, "http")+path, http.Header{"Origin": {base}})
	if err != nil {
		t.Fatalf("%v %v", err, res)
	}
	t.Cleanup(func() { c.Close() })
	return c
}

func expect(t *testing.T, c *websocket.Conn, want string) {
	t.Helper()
	c.SetReadDeadline(time.Now().Add(3 * time.Second))
	_, msg, err := c.ReadMessage()
	if err != nil || string(msg) != want {
		t.Fatalf("got %q %v, want %q", msg, err, want)
	}
}

func TestRelayThroughTheGuestsOwnApp(t *testing.T) {
	_, hostApp, hostLan := start(t)
	_, guestApp, _ := start(t)
	host := dial(t, hostApp.URL, "/lan/ws")
	guest := dial(t, guestApp.URL, "/lan/ws?peer="+strings.TrimPrefix(hostLan.URL, "http://"))
	expect(t, host, `{"t":"peer","on":true}`)
	expect(t, guest, `{"t":"peer","on":true}`)
	host.WriteMessage(websocket.TextMessage, []byte("to guest"))
	expect(t, guest, "to guest")
	guest.WriteMessage(websocket.TextMessage, []byte("to host"))
	expect(t, host, "to host")

	third := dial(t, hostLan.URL, "/lan/ws")
	expect(t, third, `{"t":"full"}`)

	guest.Close()
	expect(t, host, `{"t":"peer","on":false}`)
	dial(t, hostLan.URL, "/lan/ws") // the seat is free again
	expect(t, host, `{"t":"peer","on":true}`)
}

func TestLanSideCannotReachTheControls(t *testing.T) {
	_, _, lan := start(t)
	for _, path := range []string{"/lan/find", "/lan/window", "/lan/host"} {
		res, err := http.Get(lan.URL + path)
		if err != nil {
			t.Fatal(err)
		}
		if res.StatusCode != 404 && res.StatusCode != 405 {
			t.Errorf("%s answered %d", path, res.StatusCode)
		}
	}
}

func TestOtherWebsitesAreTurnedAway(t *testing.T) {
	_, local, _ := start(t)
	for name, change := range map[string]func(*http.Request){
		"foreign origin": func(r *http.Request) { r.Header.Set("Origin", "https://example.com") },
		"rebound name":   func(r *http.Request) { r.Host = "example.com" },
	} {
		req, _ := http.NewRequest("POST", local.URL+"/lan/host", nil)
		change(req)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		if res.StatusCode != 403 {
			t.Errorf("%s got %d", name, res.StatusCode)
		}
	}
}

func TestPagesKnowHowTheyWereOpened(t *testing.T) {
	_, local, lan := start(t)
	for base, role := range map[string]string{local.URL: `data-lan="app"`, lan.URL: `data-lan="visitor"`} {
		res, err := http.Get(base + "/")
		if err != nil {
			t.Fatal(err)
		}
		body, _ := io.ReadAll(res.Body)
		if !strings.Contains(string(body), role) {
			t.Errorf("no %s", role)
		}
		res, _ = http.Get(base + "/src/main.js")
		if ct := res.Header.Get("Content-Type"); !strings.HasPrefix(ct, "text/javascript") {
			t.Errorf("main.js served as %s", ct)
		}
	}
}

func TestParsePeer(t *testing.T) {
	for in, want := range map[string]string{
		"192.168.1.5": "192.168.1.5:47800", " http://10.0.0.2:47801/ ": "10.0.0.2:47801", "100.100.1.1": "100.100.1.1:47800",
		"8.8.8.8": "", "example.com": "", "192.168.1.5:22": "", "": "",
	} {
		if got, _ := parsePeer(in, 47800); got != want {
			t.Errorf("%q gave %q, want %q", in, got, want)
		}
	}
}
