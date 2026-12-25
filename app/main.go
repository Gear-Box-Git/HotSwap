// The desktop app: serves the game to its own window on this PC and, only when
// the player hosts a match, to one more player on the local network.
package main

import (
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"time"

	hotswap "github.com/gear-box-git/hotswap"
)

func main() {
	log.SetFlags(0)
	noWindow := flag.Bool("no-window", false, "serve without opening a window (for testing)")
	port := flag.Int("port", 47801, "port for this PC's own window")
	lanPort := flag.Int("lan-port", 47800, "port other players connect to")
	flag.Parse()

	// A steady port keeps saved settings, which browsers file under the address.
	ln, err := listenFrom("127.0.0.1", *port)
	if err != nil {
		fail("Hot Swap could not start: " + err.Error())
	}
	srv, err := newServer(hotswap.Files, *lanPort)
	if err != nil {
		fail("Hot Swap could not start: " + err.Error())
	}
	url := fmt.Sprintf("http://localhost:%d/", ln.Addr().(*net.TCPAddr).Port)
	log.Println("Hot Swap is running at", url)
	go func() {
		if err := newHTTP(srv.localHandler()).Serve(ln); err != nil {
			fail("Hot Swap stopped: " + err.Error())
		}
	}()

	if *noWindow {
		select {}
	}
	if err := openWindow(url); err != nil {
		fail("Hot Swap needs a browser such as Microsoft Edge. Open " + url + " yourself while this message is up.")
	}
	srv.waitForWindow(2*time.Minute, 8*time.Second)
	srv.stopHosting()
}

func newHTTP(h http.Handler) *http.Server {
	return &http.Server{Handler: h, ReadHeaderTimeout: 10 * time.Second}
}

// listenFrom takes the first free port at or after the one asked for.
func listenFrom(host string, port int) (net.Listener, error) {
	var last error
	for p := port; p < port+20; p++ {
		ln, err := net.Listen("tcp", fmt.Sprintf("%s:%d", host, p))
		if err == nil {
			return ln, nil
		}
		last = err
	}
	return nil, last
}

func fail(msg string) {
	log.Println(msg)
	showError(msg)
	os.Exit(1)
}
