# SJMpress

Comprima e corte vídeos no Windows, de forma simples. 100% offline (FFmpeg embutido).

## Gerar o .exe (jeito mais fácil, no Windows)
1. Instale o Node.js (LTS): https://nodejs.org
2. Descompacte este zip e dê dois cliques em **CRIAR-EXE.bat**
3. Quando terminar, abre a pasta com o `SJMpress.exe` (pode copiar a pasta inteira para qualquer PC com Windows 10/11 64 bits).

Alternativa: suba este projeto no GitHub e rode a ação **Build SJMpress (Windows)**; o zip pronto aparece em *Artifacts*.

> O Windows pode mostrar "O Windows protegeu seu computador" na primeira vez, porque o app
> ainda não tem assinatura digital paga. Clique em **Mais informações → Executar assim mesmo**.

## Atalhos
- `Espaço` reproduz/pausa a prévia · `[` começa o corte no ponto atual · `]` termina o corte no ponto atual
- Setas ← → movem a ponta do corte selecionada (Shift = 1 s)

## Desenvolver
```
npm install
npm run setup     # copia ffmpeg/ffprobe para ./bin
npm start         # abre o app em modo desenvolvimento
npm run pack      # gera release/SJMpress-win32-x64 (funciona em qualquer sistema)
npm run dist      # (no Windows) instalador .exe + versão portátil via electron-builder
```
Para o `dist`, instale também: `npm i -D electron-builder`.
