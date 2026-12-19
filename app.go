package main

import (
	"context"
	"fmt"
	"os/exec"
	goruntime "runtime"

	wruntime "github.com/wailsapp/wails/v2/pkg/runtime"

	"sjmpress/internal/engine"
)

// App é o que a interface enxerga (os métodos públicos viram funções em JavaScript).
type App struct {
	ctx context.Context
	svc *engine.Service
}

func NewApp() *App { return &App{} }

func (a *App) startup(ctx context.Context) {
	a.ctx = ctx
	ff, err := engine.ResolveFFmpeg()
	if err != nil {
		a.fatal("Não consegui preparar o FFmpeg: " + err.Error())
		return
	}
	svc, err := engine.New(ff, func(name string, data any) {
		wruntime.EventsEmit(ctx, name, data)
		// mostra o andamento no título da janela (e na barra de tarefas)
		switch v := data.(type) {
		case engine.Progress:
			wruntime.WindowSetTitle(ctx, fmt.Sprintf("SJMpress — %d%%", int(v.Percent)))
		case engine.Done:
			wruntime.WindowSetTitle(ctx, "SJMpress")
		}
	})
	if err != nil {
		a.fatal("Não consegui iniciar o motor: " + err.Error())
		return
	}
	a.svc = svc
	go svc.HW() // descobre a placa de vídeo em segundo plano
}

func (a *App) shutdown(ctx context.Context) {
	if a.svc != nil {
		a.svc.Cancel()
	}
}

func (a *App) fatal(msg string) {
	_, _ = wruntime.MessageDialog(a.ctx, wruntime.MessageDialogOptions{
		Type: wruntime.ErrorDialog, Title: "SJMpress", Message: msg,
	})
	wruntime.Quit(a.ctx)
}

/* ---- métodos chamados pela interface ---- */

func (a *App) PickFile() string {
	p, err := wruntime.OpenFileDialog(a.ctx, wruntime.OpenDialogOptions{
		Title: "Escolha um vídeo",
		Filters: []wruntime.FileFilter{
			{DisplayName: "Vídeos", Pattern: "*.mp4;*.mov;*.mkv;*.avi;*.webm;*.wmv;*.flv;*.m4v;*.mpg;*.mpeg;*.3gp;*.ts;*.mts;*.m2ts"},
			{DisplayName: "Todos os arquivos", Pattern: "*.*"},
		},
	})
	if err != nil {
		return ""
	}
	return p
}

func (a *App) PickDir() string {
	p, err := wruntime.OpenDirectoryDialog(a.ctx, wruntime.OpenDialogOptions{
		Title:                "Onde salvar o vídeo comprimido?",
		CanCreateDirectories: true,
	})
	if err != nil {
		return ""
	}
	return p
}

func (a *App) Probe(path string) engine.Info {
	if a.svc == nil {
		return engine.Info{Error: "O motor ainda não está pronto. Tente de novo em instantes."}
	}
	return a.svc.Probe(path)
}

func (a *App) Thumbs(o engine.ThumbOpts) []string {
	if a.svc == nil {
		return make([]string, o.Count)
	}
	return a.svc.Thumbs(o)
}

func (a *App) HW() engine.HWInfo {
	if a.svc == nil {
		return engine.HWInfo{}
	}
	return a.svc.HW()
}

func (a *App) Start(o engine.StartOpts) engine.StartResult {
	if a.svc == nil {
		return engine.StartResult{Error: "O motor ainda não está pronto. Tente de novo em instantes."}
	}
	return a.svc.Start(o)
}

func (a *App) Cancel() {
	if a.svc != nil {
		a.svc.Cancel()
	}
}

// Reveal abre a pasta do arquivo, já com ele selecionado.
func (a *App) Reveal(path string) {
	if path == "" {
		return
	}
	if goruntime.GOOS == "windows" {
		_ = exec.Command("explorer.exe", "/select,"+path).Start()
	}
}

// Open abre o arquivo no programa padrão (o player de vídeo).
func (a *App) Open(path string) {
	if path == "" {
		return
	}
	if goruntime.GOOS == "windows" {
		_ = exec.Command("rundll32", "url.dll,FileProtocolHandler", path).Start()
	}
}
