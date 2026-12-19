package engine

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestParseProbeRotation(t *testing.T) {
	out := `Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'a.mp4':
  Duration: 00:01:05.50, start: 0.000000, bitrate: 6153 kb/s
  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(progressive), 1920x1080 [SAR 1:1 DAR 16:9], 6023 kb/s, 29.97 fps, 30 tbr, 15360 tbn (default)
    Side data:
      displaymatrix: rotation of -90.00 degrees
  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz, stereo, fltp, 128 kb/s (default)
  Stream #0:2: Video: mjpeg (Baseline), yuvj420p, 600x600, 90k tbr (attached pic)
`
	p, err := parseProbe(out)
	if err != nil {
		t.Fatal(err)
	}
	if p.duration != 65.5 || p.width != 1080 || p.height != 1920 || p.fps != 29.97 || p.vcodec != "h264" || !p.hasAudio {
		t.Fatalf("resultado inesperado: %+v", p)
	}
}

func TestParseProbeNoVideo(t *testing.T) {
	if _, err := parseProbe("Duration: 00:00:10.00\n  Stream #0:0: Audio: mp3, 44100 Hz\n"); err == nil {
		t.Fatal("deveria falhar sem vídeo")
	}
}

func ffmpegPath(t *testing.T) string {
	p, err := ResolveFFmpeg()
	if err != nil {
		t.Skip("sem ffmpeg")
	}
	return p
}

type collector struct {
	mu   sync.Mutex
	done chan Done
	prog []Progress
}

func newCollector() *collector { return &collector{done: make(chan Done, 4)} }
func (c *collector) emit(name string, data any) {
	switch v := data.(type) {
	case Progress:
		c.mu.Lock()
		c.prog = append(c.prog, v)
		c.mu.Unlock()
	case Done:
		c.done <- v
	}
}
func (c *collector) wait(t *testing.T) Done {
	select {
	case d := <-c.done:
		return d
	case <-time.After(3 * time.Minute):
		t.Fatal("tempo esgotado")
		return Done{}
	}
}

func TestEndToEnd(t *testing.T) {
	ff := ffmpegPath(t)
	dir := t.TempDir()
	in := filepath.Join(dir, "in.mp4")
	if out, err := exec.Command(ff, "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=1280x720:r=30:d=12",
		"-f", "lavfi", "-i", "sine=f=440:d=12", "-c:v", "libx264", "-b:v", "6M", "-c:a", "aac", "-shortest", "-y", in).CombinedOutput(); err != nil {
		t.Fatalf("não gerou vídeo de teste: %v %s", err, out)
	}

	col := newCollector()
	s, err := New(ff, col.emit)
	if err != nil {
		t.Fatal(err)
	}

	info := s.Probe(in)
	if !info.Ok || info.Width != 1280 || info.Height != 720 || !info.HasAudio || info.Duration < 11.9 || info.Duration > 12.1 {
		t.Fatalf("probe: %+v", info)
	}
	if !strings.HasPrefix(info.FileURL, "http://127.0.0.1:") {
		t.Fatalf("fileUrl: %s", info.FileURL)
	}
	if bad := s.Probe("/etc/passwd"); bad.Ok || bad.Error == "" {
		t.Fatalf("arquivo que não é vídeo deveria falhar: %+v", bad)
	}

	th := s.Thumbs(ThumbOpts{File: in, Duration: info.Duration, Count: 6})
	n := 0
	for _, x := range th {
		if strings.HasPrefix(x, "data:image/jpeg;base64,") {
			n++
		}
	}
	if n != 6 {
		t.Fatalf("miniaturas: %d/6", n)
	}

	outDir := filepath.Join(dir, "saida")
	_ = os.MkdirAll(outDir, 0o755)
	base := StartOpts{Input: in, InputSize: info.Size, Duration: info.Duration, HasAudio: true, Start: 0, End: info.Duration,
		Mode: "quality", Crf: 26, TargetMB: 16, Codec: "h264", Speed: "veryfast", OutDir: outDir}

	// 1. qualidade + corte de 3 a 8 s
	o := base
	o.Start, o.End = 3, 8
	if r := s.Start(o); !r.Ok {
		t.Fatal(r.Error)
	}
	d := col.wait(t)
	if !d.Ok || d.OutSize <= 0 || d.OutSize >= info.Size {
		t.Fatalf("qualidade+corte: %+v", d)
	}
	if dur := probeDur(t, s, d.Output); dur < 4.8 || dur > 5.3 {
		t.Fatalf("duração do corte = %.2f, esperado ~5", dur)
	}
	if len(col.prog) == 0 {
		t.Fatal("nenhum evento de progresso")
	}

	// 2. tamanho exato 1 MB (duas passadas), 480p
	o = base
	o.Mode, o.TargetMB, o.Height = "size", 1, 480
	if r := s.Start(o); !r.Ok {
		t.Fatal(r.Error)
	}
	d = col.wait(t)
	if !d.Ok || d.OutSize > 1100*1024 {
		t.Fatalf("tamanho exato: %+v (%.2f MB)", d, float64(d.OutSize)/1048576)
	}
	if h := probeHeight(t, s, d.Output); h != 480 {
		t.Fatalf("altura = %d, esperado 480", h)
	}

	// 3. H.265 sem som
	o = base
	o.Codec, o.Mute, o.Crf = "h265", true, 28
	if r := s.Start(o); !r.Ok {
		t.Fatal(r.Error)
	}
	d = col.wait(t)
	if !d.Ok {
		t.Fatalf("h265: %+v", d)
	}
	if i := s.Probe(d.Output); i.HasAudio || i.VCodec != "hevc" {
		t.Fatalf("h265 sem som: %+v", i)
	}

	// 4. alvo maior que o original não pode inchar o arquivo
	o = base
	o.Mode, o.TargetMB = "size", 50
	if r := s.Start(o); !r.Ok {
		t.Fatal(r.Error)
	}
	d = col.wait(t)
	if !d.Ok || d.OutSize > info.Size {
		t.Fatalf("alvo grande inchou o arquivo: %+v (origem %d)", d, info.Size)
	}

	// 5. cancelar não deixa arquivo
	before, _ := filepath.Glob(filepath.Join(outDir, "*.mp4"))
	o = base
	o.Speed = "slow"
	if r := s.Start(o); !r.Ok {
		t.Fatal(r.Error)
	}
	time.Sleep(800 * time.Millisecond)
	s.Cancel()
	d = col.wait(t)
	after, _ := filepath.Glob(filepath.Join(outDir, "*.mp4"))
	if !d.Cancelled || len(after) != len(before) {
		t.Fatalf("cancelar: %+v, arquivos %d -> %d", d, len(before), len(after))
	}

	// 6. uma compressão por vez
	if r := s.Start(base); !r.Ok {
		t.Fatal(r.Error)
	}
	if r := s.Start(base); r.Ok {
		t.Fatal("não deveria aceitar duas compressões ao mesmo tempo")
	}
	s.Cancel()
	col.wait(t)
}

func probeDur(t *testing.T, s *Service, p string) float64 {
	i := s.Probe(p)
	if !i.Ok {
		t.Fatal(i.Error)
	}
	return i.Duration
}
func probeHeight(t *testing.T, s *Service, p string) int {
	i := s.Probe(p)
	if !i.Ok {
		t.Fatal(i.Error)
	}
	return i.Height
}
