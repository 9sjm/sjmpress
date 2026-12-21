// devserver serve a interface (pasta frontend) e o motor Go por HTTP.
// Serve só para testar e desenvolver sem o Wails. NÃO faz parte do app final.
//
//	go run ./cmd/devserver -addr 127.0.0.1:8765
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"net/http"
	"strings"
	"sync"

	"sjmpress/internal/engine"
)

type hub struct {
	mu   sync.Mutex
	subs map[chan string]bool
}

func (h *hub) emit(name string, data any) {
	b, _ := json.Marshal(data)
	msg := fmt.Sprintf("event: %s\ndata: %s\n\n", name, b)
	h.mu.Lock()
	defer h.mu.Unlock()
	for c := range h.subs {
		select {
		case c <- msg:
		default:
		}
	}
}

func main() {
	addr := flag.String("addr", "127.0.0.1:8765", "endereço")
	dir := flag.String("frontend", "frontend", "pasta da interface")
	flag.Parse()

	ff, err := engine.ResolveFFmpeg()
	if err != nil {
		log.Fatal(err)
	}
	h := &hub{subs: map[chan string]bool{}}
	svc, err := engine.New(ff, h.emit)
	if err != nil {
		log.Fatal(err)
	}

	mux := http.NewServeMux()
	files := http.FileServer(http.Dir(*dir))
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		files.ServeHTTP(w, r)
	})

	mux.HandleFunc("/events", func(w http.ResponseWriter, r *http.Request) {
		fl, ok := w.(http.Flusher)
		if !ok {
			return
		}
		w.Header().Set("Content-Type", "text/event-stream")
		w.Header().Set("Cache-Control", "no-cache")
		c := make(chan string, 64)
		h.mu.Lock()
		h.subs[c] = true
		h.mu.Unlock()
		defer func() { h.mu.Lock(); delete(h.subs, c); h.mu.Unlock() }()
		fmt.Fprint(w, ": ok\n\n")
		fl.Flush()
		for {
			select {
			case m := <-c:
				fmt.Fprint(w, m)
				fl.Flush()
			case <-r.Context().Done():
				return
			}
		}
	})

	mux.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) {
		method := strings.TrimPrefix(r.URL.Path, "/api/")
		var args []json.RawMessage
		_ = json.NewDecoder(r.Body).Decode(&args)
		arg := func(i int, v any) {
			if i < len(args) {
				_ = json.Unmarshal(args[i], v)
			}
		}
		var res any
		switch method {
		case "PickFile", "PickDir":
			res = ""
		case "Probe":
			var p string
			arg(0, &p)
			res = svc.Probe(p)
		case "Thumbs":
			var o engine.ThumbOpts
			arg(0, &o)
			res = svc.Thumbs(o)
		case "HW":
			res = svc.HW()
		case "Start":
			var o engine.StartOpts
			arg(0, &o)
			res = svc.Start(o)
		case "Cancel":
			svc.Cancel()
		case "Reveal", "Open":
		default:
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(res)
	})

	log.Printf("SJMpress (dev) em http://%s  — ffmpeg: %s", *addr, ff)
	log.Fatal(http.ListenAndServe(*addr, mux))
}
