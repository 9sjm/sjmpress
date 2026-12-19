# SJMpress

Comprima e corte vídeos no Windows, de forma simples. Um arquivo só (`SJMpress.exe`), 100% offline.

## Usar
Baixe o `SJMpress.exe` na aba **Releases** e abra. Funciona no Windows 10 e 11 (64 bits), sem instalar nada.

> O Windows pode avisar "O Windows protegeu seu computador" porque o app não tem assinatura digital paga.
> Clique em **Mais informações → Executar assim mesmo**.

## Atalhos
`Espaço` reproduz/pausa · `[` começa o corte no ponto atual · `]` termina o corte no ponto atual ·
setas ← → movem a ponta do corte (Shift = 1 s)

## Como é feito
- **Go + Wails** (janela nativa com WebView2) e interface em HTML/CSS/JS (`frontend/`).
- **Motor** em Go (`internal/engine`): lê o vídeo, corta e comprime chamando o FFmpeg (modo qualidade ou tamanho exato em 2 passadas, H.264/H.265, aceleração por placa de vídeo NVIDIA/Intel/AMD).
- O **FFmpeg** vai compactado (XZ) dentro do próprio `.exe` e é extraído na primeira abertura.

## Gerar o .exe
Pelo GitHub: aba **Actions → Build SJMpress (Windows) → Run workflow**. O `.exe` sai em **Releases** em uns 5 minutos.

## Desenvolver (qualquer sistema com Go 1.24)
```
go test ./internal/engine/            # testes do motor (precisa de ffmpeg no PATH)
go run ./cmd/devserver                # interface no navegador em http://127.0.0.1:8765, sem Wails
```

## Licenças
O FFmpeg incluído é um build GPL (https://ffmpeg.org, build de https://github.com/eugeneware/ffmpeg-static).
