package engine

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
)

// mediaServer entrega os vídeos escolhidos para a prévia (<video>) por um
// servidor local, só em 127.0.0.1, com suporte a Range (avançar/voltar no vídeo).
// Só serve arquivos que o usuário abriu no app, cada um com um código aleatório.
type mediaServer struct {
	ln    net.Listener
	mu    sync.RWMutex
	files map[string]string
	base  string
}

func newMediaServer() (*mediaServer, error) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	m := &mediaServer{ln: ln, files: map[string]string{}, base: "http://" + ln.Addr().String()}
	mux := http.NewServeMux()
	mux.HandleFunc("/media/", m.serve)
	go func() { _ = http.Serve(ln, mux) }()
	return m, nil
}

func (m *mediaServer) register(path string) string {
	b := make([]byte, 12)
	_, _ = rand.Read(b)
	id := hex.EncodeToString(b)
	m.mu.Lock()
	m.files[id] = path
	m.mu.Unlock()
	return fmt.Sprintf("%s/media/%s%s", m.base, id, strings.ToLower(filepath.Ext(path)))
}

func (m *mediaServer) serve(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimPrefix(r.URL.Path, "/media/")
	if i := strings.IndexByte(id, '.'); i >= 0 {
		id = id[:i]
	}
	m.mu.RLock()
	path, ok := m.files[id]
	m.mu.RUnlock()
	if !ok {
		http.NotFound(w, r)
		return
	}
	f, err := os.Open(path)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil || st.IsDir() {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	http.ServeContent(w, r, filepath.Base(path), st.ModTime(), f)
}
