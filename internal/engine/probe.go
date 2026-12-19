package engine

import (
	"errors"
	"math"
	"regexp"
	"strconv"
	"strings"
)

var (
	reDur   = regexp.MustCompile(`Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)`)
	reRes   = regexp.MustCompile(`[,\s](\d{2,5})x(\d{2,5})(?:[\s,\[]|$)`)
	reFps   = regexp.MustCompile(`(\d+(?:\.\d+)?)\s*fps`)
	reRot   = regexp.MustCompile(`rotation of (-?\d+(?:\.\d+)?) degrees`)
	reCodec = regexp.MustCompile(`Video:\s*([^\s,(]+)`)
)

type probeData struct {
	duration float64
	width    int
	height   int
	fps      float64
	vcodec   string
	hasAudio bool
}

// parseProbe lê a saída de "ffmpeg -i arquivo" (que vai para o stderr).
func parseProbe(out string) (probeData, error) {
	var p probeData
	if m := reDur.FindStringSubmatch(out); m != nil {
		h, _ := strconv.ParseFloat(m[1], 64)
		mi, _ := strconv.ParseFloat(m[2], 64)
		s, _ := strconv.ParseFloat(m[3], 64)
		p.duration = h*3600 + mi*60 + s
	}

	sawVideo, inVideo := false, false
	for _, line := range strings.Split(out, "\n") {
		t := strings.TrimSpace(line)
		if strings.HasPrefix(t, "Stream #") {
			inVideo = false
			switch {
			case strings.Contains(t, "Video:"):
				if sawVideo || strings.Contains(t, "attached pic") {
					continue
				}
				sawVideo, inVideo = true, true
				rest := t[strings.Index(t, "Video:"):]
				if m := reCodec.FindStringSubmatch(rest); m != nil {
					p.vcodec = m[1]
				}
				if m := reRes.FindStringSubmatch(rest); m != nil {
					p.width, _ = strconv.Atoi(m[1])
					p.height, _ = strconv.Atoi(m[2])
				}
				if m := reFps.FindStringSubmatch(rest); m != nil {
					p.fps, _ = strconv.ParseFloat(m[1], 64)
				}
			case strings.Contains(t, "Audio:"):
				p.hasAudio = true
			}
			continue
		}
		if inVideo {
			if m := reRot.FindStringSubmatch(t); m != nil {
				rot, _ := strconv.ParseFloat(m[1], 64)
				if int(math.Round(math.Abs(rot)))%180 == 90 {
					p.width, p.height = p.height, p.width
				}
			}
		}
	}

	if !sawVideo || p.width == 0 {
		return p, errors.New("Esse arquivo não tem vídeo.")
	}
	if p.duration <= 0 {
		return p, errors.New("Não consegui descobrir a duração desse vídeo.")
	}
	return p, nil
}
