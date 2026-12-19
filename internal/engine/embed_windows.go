//go:build windows

package engine

import (
	"bytes"
	_ "embed"
	"fmt"
	"io"
	"os"
	"path/filepath"

	"github.com/ulikunitz/xz"
)

// O FFmpeg vai dentro do próprio SJMpress.exe, compactado em XZ.
// O arquivo ffmpeg.exe.xz é criado no build (veja .github/workflows/build.yml).
//
//go:embed ffmpeg.exe.xz
var ffmpegXZ []byte

// embeddedFFmpeg descompacta o FFmpeg embutido na primeira execução
// e reaproveita nas seguintes.
func embeddedFFmpeg() (string, error) {
	base, err := os.UserCacheDir()
	if err != nil || base == "" {
		base = os.TempDir()
	}
	dir := filepath.Join(base, "SJMpress", "bin")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	name := fmt.Sprintf("ffmpeg-%d.exe", len(ffmpegXZ))
	target := filepath.Join(dir, name)
	if st, err := os.Stat(target); err == nil && st.Size() > 1<<20 {
		return target, nil
	}

	r, err := xz.NewReader(bytes.NewReader(ffmpegXZ))
	if err != nil {
		return "", err
	}
	tmp := target + ".part"
	f, err := os.Create(tmp)
	if err != nil {
		return "", err
	}
	if _, err := io.Copy(f, r); err != nil {
		f.Close()
		os.Remove(tmp)
		return "", err
	}
	if err := f.Close(); err != nil {
		os.Remove(tmp)
		return "", err
	}
	if err := os.Rename(tmp, target); err != nil {
		os.Remove(tmp)
		return "", err
	}
	// apaga versões antigas
	if old, _ := filepath.Glob(filepath.Join(dir, "ffmpeg-*.exe")); old != nil {
		for _, o := range old {
			if o != target {
				os.Remove(o)
			}
		}
	}
	return target, nil
}
