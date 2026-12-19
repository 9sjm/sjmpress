//go:build !windows

package engine

import "errors"

func embeddedFFmpeg() (string, error) { return "", errors.New("sem FFmpeg embutido nesta plataforma") }
