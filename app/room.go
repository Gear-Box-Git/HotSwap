package main

import (
	"net/http"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

// A room is two seats and a relay. The host's page runs the match and the guest's
// page draws it; the app only passes messages between them.
const (
	seatHost = iota
	seatGuest
)

const (
	maxMessage = 64 << 10
	maxQueue   = 600 // about ten seconds of play: past that the player has gone
	silence    = 12 * time.Second
)

var upgrader = websocket.Upgrader{CheckOrigin: func(*http.Request) bool { return true }} // guard has checked it

type room struct {
	mu    sync.Mutex
	seats [2]*player
}

type player struct {
	conn *websocket.Conn
	out  chan []byte
	once sync.Once
	done chan struct{}
}

func newRoom() *room { return &room{} }

func (p *player) close() { p.once.Do(func() { close(p.done) }) }

func (p *player) send(msg []byte) {
	select {
	case p.out <- msg:
	case <-p.done:
	default:
		p.close() // hopelessly behind
	}
}

func (rm *room) serve(w http.ResponseWriter, r *http.Request, seat int) {
	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	p := &player{conn: conn, out: make(chan []byte, maxQueue), done: make(chan struct{})}

	rm.mu.Lock()
	if rm.seats[seat] != nil && seat == seatGuest {
		rm.mu.Unlock()
		conn.WriteMessage(websocket.TextMessage, []byte(`{"t":"full"}`))
		conn.Close()
		return
	}
	if old := rm.seats[seat]; old != nil {
		old.close() // the host's own page reloaded
	}
	rm.seats[seat] = p
	other := rm.seats[1-seat]
	if other != nil {
		other.send([]byte(`{"t":"peer","on":true}`))
		p.send([]byte(`{"t":"peer","on":true}`))
	}
	rm.mu.Unlock()

	go p.write()
	conn.SetReadLimit(maxMessage)
	alive := func() { conn.SetReadDeadline(time.Now().Add(silence)) }
	alive()
	conn.SetPongHandler(func(string) error { alive(); return nil })
	for {
		kind, msg, err := conn.ReadMessage()
		if err != nil {
			break
		}
		alive()
		if kind != websocket.TextMessage {
			continue
		}
		rm.mu.Lock()
		if to := rm.seats[1-seat]; to != nil && rm.seats[seat] == p {
			to.send(msg)
		}
		rm.mu.Unlock()
	}

	p.close()
	rm.mu.Lock()
	if rm.seats[seat] == p {
		rm.seats[seat] = nil
		if to := rm.seats[1-seat]; to != nil {
			to.send([]byte(`{"t":"peer","on":false}`))
		}
	}
	rm.mu.Unlock()
}

func (p *player) write() {
	ping := time.NewTicker(3 * time.Second)
	defer ping.Stop()
	defer p.conn.Close()
	for {
		select {
		case msg := <-p.out:
			p.conn.SetWriteDeadline(time.Now().Add(silence))
			if p.conn.WriteMessage(websocket.TextMessage, msg) != nil {
				return
			}
		case <-ping.C:
			if p.conn.WriteControl(websocket.PingMessage, nil, time.Now().Add(silence)) != nil {
				return
			}
		case <-p.done:
			return
		}
	}
}

func (rm *room) kick(seat int) {
	rm.mu.Lock()
	defer rm.mu.Unlock()
	if rm.seats[seat] != nil {
		rm.seats[seat].close()
	}
}
