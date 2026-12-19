package engine

import (
	"bufio"
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// Service reúne tudo o que a interface pode pedir.
type Service struct {
	ffmpeg string
	emit   func(name string, data any)
	media  *mediaServer

	mu  sync.Mutex
	job *job

	hwOnce sync.Once
	hw     HWInfo
}

type job struct {
	cmd       *exec.Cmd
	cancelled atomic.Bool
	startedAt time.Time
}

// New cria o serviço. emit envia eventos ("job:progress", "job:done") para a interface.
func New(ffmpegPath string, emit func(string, any)) (*Service, error) {
	ms, err := newMediaServer()
	if err != nil {
		return nil, err
	}
	if emit == nil {
		emit = func(string, any) {}
	}
	return &Service{ffmpeg: ffmpegPath, emit: emit, media: ms}, nil
}

/* ------------------------------------------------------------------ */
/* Análise                                                             */
/* ------------------------------------------------------------------ */

func (s *Service) command(ctx context.Context, args ...string) *exec.Cmd {
	cmd := exec.CommandContext(ctx, s.ffmpeg, args...)
	hideWindow(cmd)
	return cmd
}

// Probe lê duração, resolução, etc. de um vídeo.
func (s *Service) Probe(path string) Info {
	st, err := os.Stat(path)
	if err != nil || st.IsDir() {
		return Info{Error: "Arquivo não encontrado."}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	out, _ := s.command(ctx, "-hide_banner", "-i", path).CombinedOutput() // sai com erro 1 de propósito
	pd, err := parseProbe(string(out))
	if err != nil {
		if !strings.Contains(string(out), "Input #0") {
			return Info{Error: "Não consegui abrir esse arquivo. Ele é mesmo um vídeo?"}
		}
		return Info{Error: err.Error()}
	}
	return Info{
		Ok: true, Path: path, Name: filepath.Base(path), Dir: filepath.Dir(path),
		Size: st.Size(), Duration: pd.duration, Width: pd.width, Height: pd.height,
		Fps: math.Round(pd.fps*10) / 10, VCodec: pd.vcodec, HasAudio: pd.hasAudio,
		FileURL: s.media.register(path),
	}
}

// Thumbs gera miniaturas (data URLs) para a linha do tempo. Falhas viram "".
func (s *Service) Thumbs(o ThumbOpts) []string {
	if o.Count <= 0 || o.Count > 40 {
		o.Count = 12
	}
	out := make([]string, o.Count)
	tmp, err := os.MkdirTemp("", "sjm-th-")
	if err != nil {
		return out
	}
	defer os.RemoveAll(tmp)

	var wg sync.WaitGroup
	sem := make(chan struct{}, 4)
	for i := 0; i < o.Count; i++ {
		wg.Add(1)
		sem <- struct{}{}
		go func(i int) {
			defer wg.Done()
			defer func() { <-sem }()
			t := math.Max(0, math.Min(o.Duration-0.2, (float64(i)+0.5)*(o.Duration/float64(o.Count))))
			f := filepath.Join(tmp, fmt.Sprintf("t%d.jpg", i))
			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			defer cancel()
			err := s.command(ctx, "-v", "error", "-ss", fmt.Sprintf("%.2f", t), "-i", o.File,
				"-frames:v", "1", "-vf", "scale=-2:96", "-q:v", "5", "-y", f).Run()
			if err != nil {
				return
			}
			if b, err := os.ReadFile(f); err == nil {
				out[i] = "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(b)
			}
		}(i)
	}
	wg.Wait()
	return out
}

/* ------------------------------------------------------------------ */
/* Placa de vídeo                                                      */
/* ------------------------------------------------------------------ */

type hwEnc struct{ name, label, h264, h265 string }

var hwEncoders = []hwEnc{
	{"nvenc", "NVIDIA", "h264_nvenc", "hevc_nvenc"},
	{"qsv", "Intel", "h264_qsv", "hevc_qsv"},
	{"amf", "AMD", "h264_amf", "hevc_amf"},
}

func (s *Service) testEncoder(enc string) bool {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	err := s.command(ctx, "-v", "error", "-f", "lavfi", "-i", "color=c=black:s=320x240:d=0.4",
		"-frames:v", "5", "-c:v", enc, "-f", "null", "-").Run()
	return err == nil
}

// HW descobre (uma vez) se dá para usar a placa de vídeo.
func (s *Service) HW() HWInfo {
	s.hwOnce.Do(func() {
		for _, e := range hwEncoders {
			if s.testEncoder(e.h264) {
				s.hw = HWInfo{Available: true, Name: e.name, Label: e.label, H265: s.testEncoder(e.h265)}
				return
			}
		}
	})
	return s.hw
}

func (s *Service) hwEncoder(name string, hevc bool) string {
	for _, e := range hwEncoders {
		if e.name == name {
			if hevc {
				return e.h265
			}
			return e.h264
		}
	}
	return ""
}

/* ------------------------------------------------------------------ */
/* Compressão                                                          */
/* ------------------------------------------------------------------ */

func (s *Service) videoArgs(o StartOpts, kbps, pass int, passBase string) []string {
	hevc := o.Codec == "h265"
	hw := s.HW()
	useHW := o.HW && hw.Available && (!hevc || hw.H265)
	crf := o.Crf
	if hevc {
		crf += 5 // x265 precisa de CRF ~5 maior para a mesma qualidade visual
	}
	crfS := strconv.Itoa(crf)
	var a []string

	if useHW {
		a = append(a, "-c:v", s.hwEncoder(hw.Name, hevc))
		switch {
		case o.Mode == "size":
			a = append(a, "-b:v", fmt.Sprintf("%dk", kbps), "-maxrate", fmt.Sprintf("%dk", int(float64(kbps)*1.4)),
				"-bufsize", fmt.Sprintf("%dk", kbps*2))
			if hw.Name == "nvenc" {
				a = append(a, "-rc", "vbr")
			}
		case hw.Name == "nvenc":
			a = append(a, "-rc", "vbr", "-cq", crfS, "-b:v", "0", "-preset", "p5")
		case hw.Name == "qsv":
			a = append(a, "-global_quality", crfS, "-preset", "slow")
		default: // amf
			a = append(a, "-rc", "cqp", "-qp_i", crfS, "-qp_p", crfS, "-qp_b", crfS, "-quality", "quality")
		}
		if hevc {
			a = append(a, "-tag:v", "hvc1")
		}
		return a
	}

	if hevc {
		a = append(a, "-c:v", "libx265", "-preset", o.Speed, "-tag:v", "hvc1")
	} else {
		a = append(a, "-c:v", "libx264", "-preset", o.Speed)
	}
	if o.Mode == "size" {
		a = append(a, "-b:v", fmt.Sprintf("%dk", kbps))
		if !hevc {
			a = append(a, "-maxrate", fmt.Sprintf("%dk", int(float64(kbps)*1.5)), "-bufsize", fmt.Sprintf("%dk", kbps*2))
		}
		if pass > 0 {
			if hevc {
				a = append(a, "-x265-params", fmt.Sprintf("pass=%d:stats=%s.log:log-level=error", pass, passBase))
			} else {
				a = append(a, "-pass", strconv.Itoa(pass), "-passlogfile", passBase)
			}
		}
	} else {
		a = append(a, "-crf", crfS)
		if hevc {
			a = append(a, "-x265-params", "log-level=error")
		}
	}
	return a
}

func uniqueOutput(dir, base string) string {
	cand := filepath.Join(dir, base+"_sjmpress.mp4")
	for n := 2; ; n++ {
		if _, err := os.Stat(cand); os.IsNotExist(err) {
			return cand
		}
		cand = filepath.Join(dir, fmt.Sprintf("%s_sjmpress_%d.mp4", base, n))
	}
}

var reTimeUs = regexp.MustCompile(`^out_time_(?:us|ms)=(\d+)`)

type runInfo struct {
	clipLen      float64
	p0, p1       float64
	pass, passes int
	cwd          string
}

func (s *Service) runFFmpeg(j *job, args []string, ri runInfo) error {
	full := append([]string{"-hide_banner", "-nostdin", "-progress", "pipe:1", "-nostats"}, args...)
	cmd := exec.Command(s.ffmpeg, full...)
	cmd.Dir = ri.cwd
	hideWindow(cmd)
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	var tail tailBuf
	cmd.Stderr = &tail
	if err := cmd.Start(); err != nil {
		return err
	}
	s.mu.Lock()
	j.cmd = cmd
	s.mu.Unlock()
	if j.cancelled.Load() { // cancelado entre uma passada e outra
		_ = cmd.Process.Kill()
	}

	speed := ""
	var last time.Time
	sc := bufio.NewScanner(stdout)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if strings.HasPrefix(line, "speed=") {
			speed = strings.TrimSpace(line[6:])
			continue
		}
		m := reTimeUs.FindStringSubmatch(line)
		if m == nil {
			continue
		}
		us, _ := strconv.ParseFloat(m[1], 64)
		frac := math.Min(1, us/1e6/ri.clipLen)
		percent := ri.p0 + (ri.p1-ri.p0)*frac
		if time.Since(last) < 120*time.Millisecond {
			continue
		}
		last = time.Now()
		var eta *float64
		if percent > 3 {
			e := time.Since(j.startedAt).Seconds() * (100 - percent) / percent
			eta = &e
		}
		s.emit("job:progress", Progress{Percent: percent, Speed: speed, Eta: eta, Pass: ri.pass, Passes: ri.passes})
	}
	err = cmd.Wait()
	if j.cancelled.Load() {
		return errCancelled
	}
	if err != nil {
		msg := strings.TrimSpace(tail.String())
		if msg == "" {
			msg = err.Error()
		}
		return errors.New(msg)
	}
	return nil
}

var errCancelled = errors.New("cancelado")

// tailBuf guarda só o final do stderr (para mostrar o motivo de um erro).
type tailBuf struct {
	mu sync.Mutex
	b  []byte
}

func (t *tailBuf) Write(p []byte) (int, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.b = append(t.b, p...)
	if len(t.b) > 2500 {
		t.b = t.b[len(t.b)-2500:]
	}
	return len(p), nil
}
func (t *tailBuf) String() string { t.mu.Lock(); defer t.mu.Unlock(); return string(t.b) }

// Start começa a compressão em segundo plano. O resultado chega pelos eventos.
func (s *Service) Start(o StartOpts) StartResult {
	s.mu.Lock()
	if s.job != nil {
		s.mu.Unlock()
		return StartResult{Error: "Já existe uma compressão em andamento."}
	}
	if st, err := os.Stat(o.Input); err != nil || st.IsDir() {
		s.mu.Unlock()
		return StartResult{Error: "Arquivo de origem não encontrado."}
	}
	start := math.Max(0, o.Start)
	end := o.End
	if end <= 0 || end > o.Duration {
		end = o.Duration
	}
	clipLen := end - start
	if clipLen < 0.2 {
		s.mu.Unlock()
		return StartResult{Error: "O trecho escolhido é curto demais."}
	}
	trimmed := start > 0.05 || end < o.Duration-0.05

	outDir := filepath.Dir(o.Input)
	if o.OutDir != "" {
		if st, err := os.Stat(o.OutDir); err == nil && st.IsDir() {
			outDir = o.OutDir
		}
	}
	base := strings.TrimSuffix(filepath.Base(o.Input), filepath.Ext(o.Input))
	output := uniqueOutput(outDir, base)

	// Bitrate alvo (modo "tamanho exato")
	kbps := 0
	audioK := 128
	if o.Mute || !o.HasAudio {
		audioK = 0
	}
	if o.Mode == "size" {
		totalK := o.TargetMB * 1024 * 1024 * 8 * 0.95 / clipLen / 1000
		// Nunca pedir mais bitrate do que o vídeo original já tem (senão o arquivo só incharia)
		if srcK := float64(o.InputSize) * 8 / o.Duration / 1000; srcK > 0 {
			totalK = math.Min(totalK, srcK*0.85)
		}
		if audioK > 0 && totalK < 500 {
			audioK = 64
		}
		kbps = int(math.Max(40, math.Floor(totalK-float64(audioK))))
	}

	tmpDir, err := os.MkdirTemp("", "sjm-job-")
	if err != nil {
		s.mu.Unlock()
		return StartResult{Error: "Não consegui criar uma pasta temporária."}
	}

	var common []string
	if trimmed {
		common = append(common, "-ss", fmt.Sprintf("%.3f", start), "-t", fmt.Sprintf("%.3f", clipLen))
	}
	common = append(common, "-i", o.Input, "-map", "0:v:0", "-sn", "-dn")
	if o.Height > 0 {
		common = append(common, "-vf", fmt.Sprintf("scale=-2:'min(ih,%d)'", o.Height))
	}
	common = append(common, "-pix_fmt", "yuv420p")

	audio := []string{"-an"}
	if audioK > 0 {
		audio = []string{"-map", "0:a:0?", "-c:a", "aac", "-b:a", fmt.Sprintf("%dk", audioK)}
	}

	hw := s.HW()
	twoPass := o.Mode == "size" && !(o.HW && hw.Available)
	j := &job{startedAt: time.Now()}
	s.job = j
	s.mu.Unlock()

	go func() {
		defer func() {
			s.mu.Lock()
			s.job = nil
			s.mu.Unlock()
			os.RemoveAll(tmpDir)
		}()
		const passBase = "sjmpass"
		join := func(parts ...[]string) []string {
			var r []string
			for _, p := range parts {
				r = append(r, p...)
			}
			return r
		}
		var runErr error
		if twoPass {
			runErr = s.runFFmpeg(j, join(common, s.videoArgs(o, kbps, 1, passBase), []string{"-an", "-f", "null", "-"}),
				runInfo{clipLen: clipLen, p0: 0, p1: 38, pass: 1, passes: 2, cwd: tmpDir})
			if runErr == nil {
				runErr = s.runFFmpeg(j, join(common, s.videoArgs(o, kbps, 2, passBase), audio, []string{"-movflags", "+faststart", "-y", output}),
					runInfo{clipLen: clipLen, p0: 38, p1: 100, pass: 2, passes: 2, cwd: tmpDir})
			}
		} else {
			runErr = s.runFFmpeg(j, join(common, s.videoArgs(o, kbps, 0, passBase), audio, []string{"-movflags", "+faststart", "-y", output}),
				runInfo{clipLen: clipLen, p0: 0, p1: 100, pass: 1, passes: 1, cwd: tmpDir})
		}

		switch {
		case runErr == nil:
			st, err := os.Stat(output)
			if err != nil {
				s.emit("job:done", Done{Error: "O arquivo final não foi criado."})
				return
			}
			s.emit("job:done", Done{Ok: true, Output: output, OutSize: st.Size(), InSize: o.InputSize, ClipLen: clipLen})
		case errors.Is(runErr, errCancelled):
			os.Remove(output)
			s.emit("job:done", Done{Cancelled: true})
		default:
			os.Remove(output)
			lines := strings.Split(strings.TrimSpace(runErr.Error()), "\n")
			if len(lines) > 3 {
				lines = lines[len(lines)-3:]
			}
			s.emit("job:done", Done{Error: strings.Join(lines, " ")})
		}
	}()

	return StartResult{Ok: true, Output: output}
}

// Cancel interrompe a compressão em andamento.
func (s *Service) Cancel() {
	s.mu.Lock()
	j := s.job
	s.mu.Unlock()
	if j == nil {
		return
	}
	j.cancelled.Store(true)
	s.mu.Lock()
	cmd := j.cmd
	s.mu.Unlock()
	if cmd != nil && cmd.Process != nil {
		_ = cmd.Process.Kill()
	}
}
