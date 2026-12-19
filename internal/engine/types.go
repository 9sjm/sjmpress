// Package engine é o motor do SJMpress: lê vídeos, corta e comprime usando o FFmpeg.
// Só usa a biblioteca padrão do Go.
package engine

// Info descreve um vídeo analisado.
type Info struct {
	Ok       bool    `json:"ok"`
	Error    string  `json:"error,omitempty"`
	Path     string  `json:"path,omitempty"`
	Name     string  `json:"name,omitempty"`
	Dir      string  `json:"dir,omitempty"`
	Size     int64   `json:"size,omitempty"`
	Duration float64 `json:"duration,omitempty"`
	Width    int     `json:"width,omitempty"`
	Height   int     `json:"height,omitempty"`
	Fps      float64 `json:"fps,omitempty"`
	VCodec   string  `json:"vcodec,omitempty"`
	HasAudio bool    `json:"hasAudio"`
	FileURL  string  `json:"fileUrl,omitempty"`
}

// ThumbOpts pede miniaturas para a linha do tempo.
type ThumbOpts struct {
	File     string  `json:"file"`
	Duration float64 `json:"duration"`
	Count    int     `json:"count"`
}

// HWInfo diz se há codificação por placa de vídeo.
type HWInfo struct {
	Available bool   `json:"available"`
	Name      string `json:"name,omitempty"`
	Label     string `json:"label,omitempty"`
	H265      bool   `json:"h265"`
}

// StartOpts são as opções de uma compressão.
type StartOpts struct {
	Input     string  `json:"input"`
	InputSize int64   `json:"inputSize"`
	Duration  float64 `json:"duration"`
	HasAudio  bool    `json:"hasAudio"`
	Start     float64 `json:"start"`
	End       float64 `json:"end"`
	Mode      string  `json:"mode"` // "quality" ou "size"
	Crf       int     `json:"crf"`
	TargetMB  float64 `json:"targetMB"`
	Height    int     `json:"height"`
	Codec     string  `json:"codec"` // "h264" ou "h265"
	Speed     string  `json:"speed"` // preset do x264/x265
	Mute      bool    `json:"mute"`
	HW        bool    `json:"hw"`
	OutDir    string  `json:"outDir"`
}

// StartResult é a resposta imediata de Start.
type StartResult struct {
	Ok     bool   `json:"ok"`
	Error  string `json:"error,omitempty"`
	Output string `json:"output,omitempty"`
}

// Progress é emitido várias vezes por segundo durante a compressão.
type Progress struct {
	Percent float64  `json:"percent"`
	Speed   string   `json:"speed"`
	Eta     *float64 `json:"eta"`
	Pass    int      `json:"pass"`
	Passes  int      `json:"passes"`
}

// Done é emitido quando a compressão termina, falha ou é cancelada.
type Done struct {
	Ok        bool    `json:"ok"`
	Cancelled bool    `json:"cancelled,omitempty"`
	Error     string  `json:"error,omitempty"`
	Output    string  `json:"output,omitempty"`
	OutSize   int64   `json:"outSize,omitempty"`
	InSize    int64   `json:"inSize,omitempty"`
	ClipLen   float64 `json:"clipLen,omitempty"`
}
