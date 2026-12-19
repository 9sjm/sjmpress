//go:build windows

package engine

import (
	"os/exec"
	"syscall"
)

// hideWindow impede que apareça uma janela preta de console quando o FFmpeg roda.
func hideWindow(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000} // CREATE_NO_WINDOW
}
