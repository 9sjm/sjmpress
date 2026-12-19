package engine

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
)

// ResolveFFmpeg descobre qual FFmpeg usar:
// 1) variável SJM_FFMPEG, 2) o embutido no .exe, 3) um ffmpeg ao lado do programa, 4) o do PATH.
func ResolveFFmpeg() (string, error) {
	if p := os.Getenv("SJM_FFMPEG"); p != "" {
		if _, err := os.Stat(p); err == nil {
			return p, nil
		}
	}
	if p, err := embeddedFFmpeg(); err == nil {
		return p, nil
	}
	name := "ffmpeg"
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	if exe, err := os.Executable(); err == nil {
		cand := filepath.Join(filepath.Dir(exe), name)
		if _, err := os.Stat(cand); err == nil {
			return cand, nil
		}
	}
	if p, err := exec.LookPath("ffmpeg"); err == nil {
		return p, nil
	}
	return "", errors.New("não encontrei o FFmpeg")
}
