'use strict';
/**
 * SJMpress — processo principal (Electron)
 * Cuida da janela, do FFmpeg (corte + compressão) e da comunicação com a interface.
 */
const { app, BrowserWindow, ipcMain, dialog, shell, Notification } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn, execFile } = require('child_process');
const { pathToFileURL } = require('url');

const isWin = process.platform === 'win32';

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

let win = null;
let job = null; // { proc, cancelled }
let hwCache = null;

/* ------------------------------------------------------------------ */
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */

function binPath(name) {
  const envPath = process.env['SJM_' + name.toUpperCase()];
  if (envPath && fs.existsSync(envPath)) return envPath;
  const exe = name + (isWin ? '.exe' : '');
  const base = app.isPackaged ? path.join(process.resourcesPath, 'bin') : path.join(__dirname, 'bin');
  const p = path.join(base, exe);
  return fs.existsSync(p) ? p : name; // último recurso: PATH do sistema
}

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { maxBuffer: 64 * 1024 * 1024, windowsHide: true, ...opts }, (err, stdout, stderr) => {
      if (err) { err.stderr = stderr; reject(err); } else resolve({ stdout, stderr });
    });
  });
}

function uniqueOutput(dir, baseName) {
  let candidate = path.join(dir, `${baseName}_sjmpress.mp4`);
  let n = 2;
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${baseName}_sjmpress_${n}.mp4`);
    n++;
  }
  return candidate;
}

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

/* ------------------------------------------------------------------ */
/* Janela                                                              */
/* ------------------------------------------------------------------ */

function createWindow() {
  win = new BrowserWindow({
    width: 1120,
    height: 740,
    minWidth: 940,
    minHeight: 660,
    backgroundColor: '#0a0a14',
    show: false,
    title: 'SJMpress',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    autoHideMenuBar: true,
    ...(isWin
      ? {
          titleBarStyle: 'hidden',
          titleBarOverlay: { color: '#0a0a14', symbolColor: '#e9e9f7', height: 42 },
        }
      : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  win.removeMenu();
  win.once('ready-to-show', () => win.show());
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.on('closed', () => { win = null; });
}

app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('before-quit', () => {
  if (job && job.proc) { job.cancelled = true; try { job.proc.kill(); } catch (_) { /* ignore */ } }
});

app.on('window-all-closed', () => app.quit());

/* ------------------------------------------------------------------ */
/* Diálogos                                                            */
/* ------------------------------------------------------------------ */

ipcMain.handle('pick-file', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Escolha um vídeo',
    properties: ['openFile'],
    filters: [
      { name: 'Vídeos', extensions: ['mp4', 'mov', 'mkv', 'avi', 'webm', 'wmv', 'flv', 'm4v', 'mpg', 'mpeg', '3gp', 'ts', 'mts', 'm2ts'] },
      { name: 'Todos os arquivos', extensions: ['*'] },
    ],
  });
  return r.canceled ? null : r.filePaths[0];
});

ipcMain.handle('pick-dir', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Onde salvar o vídeo comprimido?', properties: ['openDirectory', 'createDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});

ipcMain.handle('reveal', (_e, p) => { if (p) shell.showItemInFolder(p); });
ipcMain.handle('open', (_e, p) => { if (p) return shell.openPath(p); });

/* ------------------------------------------------------------------ */
/* Análise do vídeo                                                    */
/* ------------------------------------------------------------------ */

ipcMain.handle('probe', async (_e, file) => {
  try {
    const { stdout } = await run(binPath('ffprobe'), ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file]);
    const j = JSON.parse(stdout);
    const v = (j.streams || []).find((s) => s.codec_type === 'video' && !(s.disposition && s.disposition.attached_pic));
    const a = (j.streams || []).find((s) => s.codec_type === 'audio');
    if (!v) return { ok: false, error: 'Esse arquivo não tem vídeo.' };

    let rotation = 0;
    if (v.tags && v.tags.rotate) rotation = parseInt(v.tags.rotate, 10) || 0;
    if (v.side_data_list) {
      const sd = v.side_data_list.find((x) => x.rotation !== undefined);
      if (sd) rotation = parseInt(sd.rotation, 10) || 0;
    }
    rotation = ((rotation % 360) + 360) % 360;
    let width = v.width, height = v.height;
    if (rotation === 90 || rotation === 270) [width, height] = [height, width];

    let fps = 0;
    if (v.avg_frame_rate && v.avg_frame_rate.includes('/')) {
      const [n, d] = v.avg_frame_rate.split('/').map(Number);
      if (d) fps = n / d;
    }
    const duration = parseFloat(j.format.duration) || parseFloat(v.duration) || 0;
    if (!duration) return { ok: false, error: 'Não consegui descobrir a duração desse vídeo.' };
    const stat = fs.statSync(file);

    return {
      ok: true,
      path: file,
      name: path.basename(file),
      dir: path.dirname(file),
      size: stat.size,
      duration,
      width,
      height,
      fps: Math.round(fps * 10) / 10,
      vcodec: v.codec_name,
      hasAudio: !!a,
      fileUrl: pathToFileURL(file).href,
    };
  } catch (err) {
    return { ok: false, error: 'Não consegui abrir esse arquivo. Ele é mesmo um vídeo?' };
  }
});

/* Miniaturas para a linha do tempo */
ipcMain.handle('thumbs', async (_e, { file, duration, count }) => {
  const out = new Array(count).fill(null);
  let tmp;
  try {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sjm-th-'));
    const one = async (i) => {
      const t = Math.max(0, Math.min(duration - 0.2, (i + 0.5) * (duration / count)));
      const f = path.join(tmp, `t${i}.jpg`);
      try {
        await run(binPath('ffmpeg'), ['-v', 'error', '-ss', t.toFixed(2), '-i', file, '-frames:v', '1', '-vf', 'scale=-2:96', '-q:v', '5', '-y', f]);
        out[i] = 'data:image/jpeg;base64,' + fs.readFileSync(f).toString('base64');
      } catch (_) { out[i] = null; }
    };
    let next = 0;
    await Promise.all(Array.from({ length: 4 }, async () => {
      while (next < count) { const i = next++; await one(i); }
    }));
  } finally {
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  }
  return out;
});

/* ------------------------------------------------------------------ */
/* Aceleração por placa de vídeo                                       */
/* ------------------------------------------------------------------ */

const HW_ENCODERS = {
  nvenc: { label: 'NVIDIA', h264: 'h264_nvenc', h265: 'hevc_nvenc' },
  qsv: { label: 'Intel', h264: 'h264_qsv', h265: 'hevc_qsv' },
  amf: { label: 'AMD', h264: 'h264_amf', h265: 'hevc_amf' },
};

async function testEncoder(enc) {
  try {
    await run(binPath('ffmpeg'), ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=320x240:d=0.4', '-frames:v', '5', '-c:v', enc, '-f', 'null', '-'], { timeout: 15000 });
    return true;
  } catch (_) { return false; }
}

ipcMain.handle('hw', async () => {
  if (hwCache) return hwCache;
  hwCache = { available: false };
  for (const [name, e] of Object.entries(HW_ENCODERS)) {
    if (await testEncoder(e.h264)) {
      hwCache = { available: true, name, label: e.label, h265: await testEncoder(e.h265) };
      break;
    }
  }
  return hwCache;
});

/* ------------------------------------------------------------------ */
/* Compressão                                                          */
/* ------------------------------------------------------------------ */

function videoArgs(o, kbps, pass, passBase) {
  const hevc = o.codec === 'h265';
  const hw = o.hw && hwCache && hwCache.available && (!hevc || hwCache.h265) ? hwCache : null;
  const crf = hevc ? o.crf + 5 : o.crf; // x265 precisa de CRF ~5 maior para a mesma qualidade visual
  const a = [];

  if (hw) {
    a.push('-c:v', HW_ENCODERS[hw.name][hevc ? 'h265' : 'h264']);
    if (o.mode === 'size') {
      a.push('-b:v', `${kbps}k`, '-maxrate', `${Math.round(kbps * 1.4)}k`, '-bufsize', `${Math.round(kbps * 2)}k`);
      if (hw.name === 'nvenc') a.push('-rc', 'vbr');
    } else if (hw.name === 'nvenc') {
      a.push('-rc', 'vbr', '-cq', String(crf), '-b:v', '0', '-preset', 'p5');
    } else if (hw.name === 'qsv') {
      a.push('-global_quality', String(crf), '-preset', 'slow');
    } else {
      a.push('-rc', 'cqp', '-qp_i', String(crf), '-qp_p', String(crf), '-qp_b', String(crf), '-quality', 'quality');
    }
    if (hevc) a.push('-tag:v', 'hvc1');
  } else {
    a.push('-c:v', hevc ? 'libx265' : 'libx264', '-preset', o.speed);
    if (hevc) a.push('-tag:v', 'hvc1');
    if (o.mode === 'size') {
      a.push('-b:v', `${kbps}k`);
      if (!hevc) a.push('-maxrate', `${Math.round(kbps * 1.5)}k`, '-bufsize', `${Math.round(kbps * 2)}k`);
      if (pass) {
        if (hevc) a.push('-x265-params', `pass=${pass}:stats=${passBase}.log:log-level=error`);
        else a.push('-pass', String(pass), '-passlogfile', passBase);
      }
    } else {
      a.push('-crf', String(crf));
      if (hevc) a.push('-x265-params', 'log-level=error');
    }
  }
  return a;
}

function runFfmpeg(args, cwd, clipLen, p0, p1, extra) {
  return new Promise((resolve, reject) => {
    const proc = spawn(binPath('ffmpeg'), ['-hide_banner', '-nostdin', '-progress', 'pipe:1', '-nostats', ...args], { cwd, windowsHide: true });
    job.proc = proc;
    let buf = '';
    let tail = '';
    let lastSend = 0;
    let speed = '';

    proc.stdout.on('data', (d) => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        const m = /^out_time_(?:us|ms)=(\d+)/.exec(line);
        if (/^speed=/.test(line)) speed = line.slice(6).trim();
        if (m) {
          const frac = Math.min(1, Number(m[1]) / 1e6 / clipLen);
          const percent = p0 + (p1 - p0) * frac;
          const now = Date.now();
          if (now - lastSend > 120) {
            lastSend = now;
            const elapsed = (now - job.startedAt) / 1000;
            const eta = percent > 3 ? (elapsed * (100 - percent)) / percent : null;
            send('job:progress', { percent, speed, eta, ...extra });
            if (win && !win.isDestroyed()) win.setProgressBar(percent / 100);
          }
        }
      }
    });
    proc.stderr.on('data', (d) => { tail = (tail + d.toString()).slice(-2500); });
    proc.on('error', (err) => reject(err));
    proc.on('close', (code) => {
      if (job.cancelled) return reject({ cancelled: true });
      if (code === 0) resolve();
      else reject(new Error(tail || `FFmpeg terminou com código ${code}`));
    });
  });
}

ipcMain.handle('start', async (_e, o) => {
  if (job) return { ok: false, error: 'Já existe uma compressão em andamento.' };
  if (!o || !o.input || !fs.existsSync(o.input)) return { ok: false, error: 'Arquivo de origem não encontrado.' };

  const duration = o.duration;
  const start = Math.max(0, o.start || 0);
  const end = Math.min(duration, o.end || duration);
  const clipLen = end - start;
  if (clipLen < 0.2) return { ok: false, error: 'O trecho escolhido é curto demais.' };
  const trimmed = start > 0.05 || end < duration - 0.05;

  const outDir = o.outDir && fs.existsSync(o.outDir) ? o.outDir : path.dirname(o.input);
  const baseName = path.basename(o.input, path.extname(o.input));
  const output = uniqueOutput(outDir, baseName);

  // Bitrate alvo (modo "tamanho exato")
  let kbps = 0;
  let audioK = o.mute || !o.hasAudio ? 0 : 128;
  if (o.mode === 'size') {
    let totalK = (o.targetMB * 1024 * 1024 * 8 * 0.95) / clipLen / 1000;
    // Nunca pedir mais bitrate do que o vídeo original já tem (senão o arquivo só incharia)
    const srcK = ((o.inputSize || 0) * 8) / duration / 1000;
    if (srcK > 0) totalK = Math.min(totalK, srcK * 0.85);
    if (audioK && totalK < 500) audioK = 64;
    kbps = Math.max(40, Math.floor(totalK - audioK));
  }

  const common = [];
  if (trimmed) common.push('-ss', start.toFixed(3), '-t', clipLen.toFixed(3));
  common.push('-i', o.input, '-map', '0:v:0', '-sn', '-dn');
  const vf = [];
  if (o.height > 0) vf.push(`scale=-2:'min(ih,${o.height})'`);
  if (vf.length) common.push('-vf', vf.join(','));
  common.push('-pix_fmt', 'yuv420p');

  const audio = audioK ? ['-map', '0:a:0?', '-c:a', 'aac', '-b:a', `${audioK}k`] : ['-an'];

  const twoPass = o.mode === 'size' && !(o.hw && hwCache && hwCache.available);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sjm-job-'));
  const passBase = 'sjmpass';
  job = { proc: null, cancelled: false, startedAt: Date.now() };

  (async () => {
    try {
      if (twoPass) {
        await runFfmpeg([...common, ...videoArgs(o, kbps, 1, passBase), '-an', '-f', 'null', '-'], tmpDir, clipLen, 0, 38, { pass: 1, passes: 2 });
        await runFfmpeg([...common, ...videoArgs(o, kbps, 2, passBase), ...audio, '-movflags', '+faststart', '-y', output], tmpDir, clipLen, 38, 100, { pass: 2, passes: 2 });
      } else {
        await runFfmpeg([...common, ...videoArgs(o, kbps, 0, passBase), ...audio, '-movflags', '+faststart', '-y', output], tmpDir, clipLen, 0, 100, { pass: 1, passes: 1 });
      }
      const outSize = fs.statSync(output).size;
      send('job:done', { ok: true, output, outSize, inSize: o.inputSize, clipLen });
      if (Notification.isSupported()) {
        new Notification({ title: 'SJMpress', body: 'Seu vídeo está pronto! ✨' }).show();
      }
      if (win && !win.isDestroyed() && !win.isFocused()) win.flashFrame(true);
    } catch (err) {
      try { if (fs.existsSync(output)) fs.unlinkSync(output); } catch (_) { /* ignore */ }
      if (err && err.cancelled) send('job:done', { ok: false, cancelled: true });
      else {
        const msg = String((err && err.message) || err).split('\n').filter(Boolean).slice(-3).join(' ');
        send('job:done', { ok: false, error: msg });
      }
    } finally {
      job = null;
      fs.rmSync(tmpDir, { recursive: true, force: true });
      if (win && !win.isDestroyed()) win.setProgressBar(-1);
    }
  })();

  return { ok: true, output };
});

ipcMain.handle('cancel', () => {
  if (job && job.proc) {
    job.cancelled = true;
    try { job.proc.kill(); } catch (_) { /* ignore */ }
  }
});
