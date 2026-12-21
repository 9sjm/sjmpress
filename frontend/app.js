'use strict';
/* SJMpress — lógica da interface */

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const MIN_CLIP = 0.5;

const PRESETS = [
  { id: 'balanced', name: 'Equilibrado', desc: 'Ótimo para quase tudo', crf: 26, height: 0, tag: 'Recomendado' },
  { id: 'high', name: 'Alta qualidade', desc: 'Parece igual ao original', crf: 22, height: 0 },
  { id: 'small', name: 'Menor tamanho', desc: 'Ideal para enviar rápido', crf: 31, height: 720 },
];
const MB_CHIPS = [
  { mb: 8, sub: 'bem leve' },
  { mb: 16, sub: 'WhatsApp' },
  { mb: 25, sub: 'e-mail' },
  { mb: 50, sub: 'grande' },
];

const S = {
  info: null, start: 0, end: 0,
  mode: 'quality', preset: 'balanced', mb: 16,
  height: 0, codec: 'h264', speed: 'medium', mute: false, hw: false, outDir: null,
  hwInfo: null, busy: false, outPath: null,
};

/* ---------- persistência leve ---------- */
const KEY = 'sjmpress.prefs.v1';
function savePrefs() {
  try { localStorage.setItem(KEY, JSON.stringify({ mode: S.mode, preset: S.preset, mb: S.mb, height: S.height, codec: S.codec, speed: S.speed, mute: S.mute, hw: S.hw, outDir: S.outDir })); } catch (_) { /* ignore */ }
}
function loadPrefs() {
  try { Object.assign(S, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (_) { /* ignore */ }
}

/* ---------- formatadores ---------- */
function fmtTime(t, tenths = true) {
  t = Math.max(0, t);
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  if (m >= 60) {
    const h = Math.floor(m / 60);
    return `${h}:${String(m % 60).padStart(2, '0')}:${String(Math.floor(s)).padStart(2, '0')}`;
  }
  return tenths ? `${m}:${s.toFixed(1).padStart(4, '0')}` : `${m}:${String(Math.round(s)).padStart(2, '0')}`;
}
function parseTime(str) {
  str = String(str).trim().replace(',', '.');
  if (!str) return NaN;
  const parts = str.split(':').map(Number);
  if (parts.some((n) => Number.isNaN(n))) return NaN;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}
function fmtSize(b) {
  if (b >= 1024 ** 3) return (b / 1024 ** 3).toFixed(2) + ' GB';
  if (b >= 1024 ** 2) return (b / 1024 ** 2).toFixed(b >= 100 * 1024 ** 2 ? 0 : 1) + ' MB';
  return Math.max(1, Math.round(b / 1024)) + ' KB';
}
function fmtEta(s) {
  if (s == null || !isFinite(s)) return '';
  if (s < 5) return 'quase pronto';
  if (s < 60) return `faltam ~${Math.round(s)} s`;
  return `faltam ~${Math.round(s / 60)} min`;
}

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 4200);
}

function show(id) {
  $$('.screen').forEach((s) => s.classList.toggle('active', s.id === id));
  $('#btnChange').classList.toggle('hidden', id !== 'screenEdit');
}

/* ====================================================================
   Abrir arquivo
   ==================================================================== */
async function openPath(p) {
  if (!p || S.busy) return;
  $('#loading').classList.remove('hidden');
  const info = await window.sjm.probe(p);
  $('#loading').classList.add('hidden');
  if (!info.ok) return toast(info.error);

  S.info = info; S.start = 0; S.end = info.duration;
  setupEditor();
  show('screenEdit');
  loadThumbs();
}

function setupEditor() {
  const i = S.info;
  $('#fName').textContent = i.name;
  $('#fName').title = i.path;
  $('#durTime').textContent = fmtTime(i.duration, false);
  $('#fChips').innerHTML = [fmtSize(i.size), `${i.width}×${i.height}`, fmtTime(i.duration, false)]
    .map((t) => `<span>${t}</span>`).join('');

  const vid = $('#vid');
  $('#noPreview').classList.add('hidden');
  vid.src = i.fileUrl;
  vid.load();

  $('#strip').innerHTML = '';
  $('#cMute').disabled = !i.hasAudio;
  if (!i.hasAudio) { S.mute = false; $('#cMute').checked = false; }
  updateTimeline();
  updateSummary();
}

async function loadThumbs() {
  const file = S.info.path;
  const count = 12;
  const thumbs = await window.sjm.thumbs({ file, duration: S.info.duration, count });
  if (!S.info || S.info.path !== file) return;
  const strip = $('#strip');
  strip.innerHTML = '';
  thumbs.forEach((t, k) => {
    const img = document.createElement('img');
    if (t) img.src = t;
    img.style.animationDelay = `${k * 45}ms`;
    img.draggable = false;
    strip.appendChild(img);
  });
  const first = thumbs.find(Boolean);
  if (first) $('#posterImg').src = first;
}

/* ====================================================================
   Player + linha do tempo
   ==================================================================== */
const vid = $('#vid');
const tl = $('#timeline');

vid.addEventListener('error', () => $('#noPreview').classList.remove('hidden'));
vid.addEventListener('loadeddata', () => { $('#noPreview').classList.add('hidden'); vid.currentTime = S.start; });

const player = $('#player');
function togglePlay() {
  if (!S.info) return;
  if (vid.paused) {
    if (vid.currentTime < S.start || vid.currentTime >= S.end - 0.05) vid.currentTime = S.start;
    vid.play().catch(() => {});
  } else vid.pause();
}
$('#btnPlay').addEventListener('click', togglePlay);
vid.addEventListener('click', togglePlay);
vid.addEventListener('dblclick', () => setFullscreen(!player.classList.contains('fs')));
vid.addEventListener('play', () => player.classList.add('playing'));
vid.addEventListener('pause', () => player.classList.remove('playing'));

/* ---- tela cheia: o vídeo ocupa o monitor inteiro ---- */
let idleTimer;
function wake() {
  player.classList.remove('idle');
  clearTimeout(idleTimer);
  if (player.classList.contains('fs')) idleTimer = setTimeout(() => player.classList.add('idle'), 2500);
}
function setFullscreen(on) {
  if (on && !S.info) return;
  player.classList.toggle('fs', on);
  document.body.classList.toggle('is-fs', on);
  window.sjm.win.fullscreen(on);
  wake();
}
$('#btnFs').addEventListener('click', () => setFullscreen(!player.classList.contains('fs')));
player.addEventListener('mousemove', wake);

/* ---- barra de busca do player ---- */
const seek = $('#seek');
function seekTo(ev) {
  const r = seek.getBoundingClientRect();
  vid.currentTime = clamp((ev.clientX - r.left) / r.width, 0, 1) * S.info.duration;
}
seek.addEventListener('pointerdown', (e) => {
  if (!S.info) return;
  seek.setPointerCapture(e.pointerId);
  seekTo(e);
  const up = () => { seek.removeEventListener('pointermove', seekTo); seek.removeEventListener('pointerup', up); };
  seek.addEventListener('pointermove', seekTo);
  seek.addEventListener('pointerup', up);
});

function frame() {
  if (S.info) {
    if (!vid.paused && vid.currentTime >= S.end) { vid.pause(); vid.currentTime = S.end; }
    const pct = (vid.currentTime / S.info.duration) * 100;
    $('#playhead').style.left = `${pct}%`;
    $('#seekFill').style.width = `${pct}%`;
    $('#seekKnob').style.left = `${pct}%`;
    $('#curTime').textContent = fmtTime(vid.currentTime);
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

function updateTimeline(source) {
  const d = S.info.duration;
  const a = (S.start / d) * 100, b = (S.end / d) * 100;
  $('#dimL').style.width = `${a}%`;
  $('#dimR').style.width = `${100 - b}%`;
  $('#sel').style.left = `${a}%`;
  $('#sel').style.width = `${b - a}%`;
  $('#hStart').style.left = `${a}%`;
  $('#hEnd').style.left = `${b}%`;
  $('#seekSel').style.left = `${a}%`;
  $('#seekSel').style.width = `${b - a}%`;
  if (source !== 'tStart') $('#tStart').value = fmtTime(S.start);
  if (source !== 'tEnd') $('#tEnd').value = fmtTime(S.end);
  const len = $('#tLen');
  const newTxt = fmtTime(S.end - S.start, false);
  if (len.textContent !== newTxt) { len.textContent = newTxt; len.classList.add('bump'); setTimeout(() => len.classList.remove('bump'), 160); }
  const trimmed = S.start > 0.05 || S.end < d - 0.05;
  $('#btnResetTrim').classList.toggle('hidden', !trimmed);
  updateSummary();
}

function setStart(t, seek = true) {
  S.start = clamp(t, 0, S.end - MIN_CLIP);
  if (seek) vid.currentTime = S.start;
  updateTimeline();
}
function setEnd(t, seek = true) {
  S.end = clamp(t, S.start + MIN_CLIP, S.info.duration);
  if (seek) vid.currentTime = Math.max(S.start, S.end - 0.05);
  updateTimeline();
}

function timeFromX(x) {
  const r = tl.getBoundingClientRect();
  return clamp((x - r.left) / r.width, 0, 1) * S.info.duration;
}

function dragHandle(el, setter) {
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault(); e.stopPropagation();
    el.setPointerCapture(e.pointerId);
    el.classList.add('drag');
    vid.pause();
    const move = (ev) => setter(timeFromX(ev.clientX));
    const up = () => { el.classList.remove('drag'); el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  });
  el.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 1 : 0.1;
    if (e.key === 'ArrowLeft') { setter((el === $('#hStart') ? S.start : S.end) - step); e.preventDefault(); }
    if (e.key === 'ArrowRight') { setter((el === $('#hStart') ? S.start : S.end) + step); e.preventDefault(); }
  });
}
dragHandle($('#hStart'), (t) => setStart(t));
dragHandle($('#hEnd'), (t) => setEnd(t));

tl.addEventListener('pointerdown', (e) => {
  if (!S.info || e.target.closest('.handle')) return;
  tl.setPointerCapture(e.pointerId);
  const seek = (ev) => { vid.currentTime = clamp(timeFromX(ev.clientX), 0, S.info.duration); };
  seek(e);
  const up = () => { tl.removeEventListener('pointermove', seek); tl.removeEventListener('pointerup', up); };
  tl.addEventListener('pointermove', seek);
  tl.addEventListener('pointerup', up);
});

function bindTimeInput(el, setter, key) {
  el.addEventListener('change', () => {
    const t = parseTime(el.value);
    if (Number.isNaN(t)) return updateTimeline();
    setter(t);
  });
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter') el.blur(); e.stopPropagation(); });
}
bindTimeInput($('#tStart'), (t) => setStart(t));
bindTimeInput($('#tEnd'), (t) => setEnd(t));

$('#btnSetStart').addEventListener('click', () => setStart(vid.currentTime, false));
$('#btnSetEnd').addEventListener('click', () => setEnd(vid.currentTime || S.info.duration, false));
$('#btnResetTrim').addEventListener('click', () => { S.start = 0; S.end = S.info.duration; vid.currentTime = 0; updateTimeline(); });

window.addEventListener('keydown', (e) => {
  if (!$('#screenEdit').classList.contains('active') || e.target.tagName === 'INPUT') return;
  if (e.key === 'Escape' && player.classList.contains('fs')) { setFullscreen(false); return; }
  if (e.key === 'f' || e.key === 'F') { setFullscreen(!player.classList.contains('fs')); return; }
  if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
  if (e.key === '[') setStart(vid.currentTime, false);
  if (e.key === ']') setEnd(vid.currentTime, false);
});

/* ====================================================================
   Opções
   ==================================================================== */
function buildPresets() {
  $('#presets').innerHTML = PRESETS.map((p) => `
    <button type="button" class="preset ${p.id === S.preset ? 'on' : ''}" data-id="${p.id}">
      <span class="idx">0${PRESETS.indexOf(p) + 1}</span>
      <span><b>${p.name.toUpperCase()}</b><small>${p.desc}</small></span>
      ${p.tag ? `<span class="tag">${p.tag}</span>` : ''}
      <span class="tick"></span>
    </button>`).join('');
  $$('.preset').forEach((b) => b.addEventListener('click', () => {
    S.preset = b.dataset.id;
    const p = PRESETS.find((x) => x.id === S.preset);
    // "Menor tamanho" já reduz para 720p, mas respeita se o usuário escolheu algo mais baixo
    if (p.height && (S.height === 0 || S.height > p.height)) setPills('#pHeight', String(p.height));
    else if (!p.height && S.height === 720 && S._autoHeight) setPills('#pHeight', '0');
    S._autoHeight = !!p.height;
    $$('.preset').forEach((x) => x.classList.toggle('on', x === b));
    savePrefs(); updateSummary();
  }));
}

function buildMbChips() {
  $('#mbChips').innerHTML = MB_CHIPS.map((c) => `<button type="button" data-mb="${c.mb}">${c.mb} MB<small>${c.sub}</small></button>`).join('');
  $$('#mbChips button').forEach((b) => b.addEventListener('click', () => setMb(Number(b.dataset.mb))));
}
function setMb(v) {
  S.mb = clamp(Math.round(v) || 1, 1, 2000);
  $('#mbInput').value = S.mb;
  $$('#mbChips button').forEach((b) => b.classList.toggle('on', Number(b.dataset.mb) === S.mb));
  savePrefs(); updateSummary();
}
$('#mbInput').addEventListener('input', (e) => { const v = Number(e.target.value); if (v > 0) { S.mb = clamp(Math.round(v), 1, 2000); $$('#mbChips button').forEach((b) => b.classList.toggle('on', Number(b.dataset.mb) === S.mb)); updateSummary(); } });
$('#mbInput').addEventListener('change', () => setMb(S.mb));
$('#mbInput').addEventListener('keydown', (e) => e.stopPropagation());

function setMode(m) {
  S.mode = m;
  $('#segMode').classList.toggle('size', m === 'size');
  $$('#segMode button').forEach((b) => b.classList.toggle('on', b.dataset.mode === m));
  $('#paneQuality').classList.toggle('hidden', m !== 'quality');
  $('#paneSize').classList.toggle('hidden', m !== 'size');
  savePrefs(); updateSummary();
}
$$('#segMode button').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));

function setPills(sel, val) {
  $$(`${sel} button`).forEach((b) => b.classList.toggle('on', b.dataset.v === String(val)));
  if (sel === '#pHeight') S.height = Number(val);
  if (sel === '#pCodec') S.codec = val;
  if (sel === '#pSpeed') S.speed = val;
}
['#pHeight', '#pCodec', '#pSpeed'].forEach((sel) => {
  $$(`${sel} button`).forEach((b) => b.addEventListener('click', () => {
    if (sel === '#pHeight') S._autoHeight = false;
    setPills(sel, b.dataset.v); savePrefs(); updateSummary();
  }));
});

$('#btnMore').addEventListener('click', () => {
  const open = !$('#more').classList.contains('open');
  $('#more').classList.toggle('open', open);
  $('#btnMore').setAttribute('aria-expanded', open);
});
$('#cMute').addEventListener('change', (e) => { S.mute = e.target.checked; savePrefs(); updateSummary(); });
$('#cHw').addEventListener('change', (e) => { S.hw = e.target.checked; savePrefs(); });
$('#btnDir').addEventListener('click', async () => {
  const d = await window.sjm.pickDir();
  if (d) { S.outDir = d; savePrefs(); updateDirLabel(); }
});
function updateDirLabel() {
  const b = $('#btnDir');
  if (S.outDir) { b.textContent = S.outDir; b.title = 'Clique para trocar. Duplo clique volta ao padrão.'; }
  else { b.textContent = 'Mesma pasta do vídeo'; b.title = ''; }
}
$('#btnDir').addEventListener('dblclick', () => { S.outDir = null; savePrefs(); updateDirLabel(); });

/* ---------- resumo ---------- */
function updateSummary() {
  if (!S.info) return;
  const len = S.end - S.start;
  const trimmed = S.start > 0.05 || S.end < S.info.duration - 0.05;
  const parts = [];
  parts.push(trimmed ? `Trecho <b>${fmtTime(len, false)}</b> de ${fmtTime(S.info.duration, false)}` : `Vídeo inteiro <b>${fmtTime(len, false)}</b>`);
  if (S.mode === 'size') parts.push(`Alvo <b>≈ ${S.mb} MB</b>`);
  else parts.push(`Modo <b>${PRESETS.find((p) => p.id === S.preset).name}</b>`);
  $('#summary').innerHTML = parts.join('<br>');

  // nota do modo "tamanho exato"
  const note = $('#sizeNote');
  note.classList.remove('warn');
  if (S.mode === 'size') {
    const clipOrig = (S.info.size * len) / S.info.duration;
    const kbps = (S.mb * 1024 * 1024 * 8 * 0.95) / len / 1000;
    if (S.mb * 1024 * 1024 >= clipOrig * 0.98) {
      note.textContent = `Esse trecho já pesa ~${fmtSize(clipOrig)}. Para ele ficar menor, escolha um alvo abaixo disso.`;
      note.classList.add('warn');
    } else if (kbps < 250) {
      note.textContent = 'Alvo bem pequeno para essa duração — a imagem vai perder bastante qualidade. Se puder, aumente o tamanho ou corte o vídeo.';
      note.classList.add('warn');
    } else {
      note.textContent = 'O SJMpress calcula a qualidade máxima possível para caber nesse tamanho.';
    }
  }
}

/* ====================================================================
   Comprimir
   ==================================================================== */
$('#btnGo').addEventListener('click', async () => {
  if (!S.info || S.busy) return;
  vid.pause();
  setFullscreen(false);
  const preset = PRESETS.find((p) => p.id === S.preset);
  const res = await window.sjm.start({
    input: S.info.path, inputSize: S.info.size, duration: S.info.duration, hasAudio: S.info.hasAudio,
    start: S.start, end: S.end,
    mode: S.mode, crf: preset.crf, targetMB: S.mb,
    height: S.height, codec: S.codec, speed: S.speed, mute: S.mute,
    hw: S.hw && !!(S.hwInfo && S.hwInfo.available), outDir: S.outDir,
  });
  if (!res.ok) return toast(res.error);
  S.busy = true;
  resetProgress();
  show('screenWork');
});

const CIRC = 2 * Math.PI * 100;
const TICKS = 90;
(function buildTicks() {
  const g = $('#ticks');
  const NS = 'http://www.w3.org/2000/svg';
  for (let i = 0; i < TICKS; i++) {
    const a = (i / TICKS) * Math.PI * 2 - Math.PI / 2;
    const l = document.createElementNS(NS, 'line');
    l.setAttribute('x1', 150 + Math.cos(a) * 118); l.setAttribute('y1', 150 + Math.sin(a) * 118);
    l.setAttribute('x2', 150 + Math.cos(a) * 131); l.setAttribute('y2', 150 + Math.sin(a) * 131);
    g.appendChild(l);
  }
})();
function setTicks(p) {
  const on = Math.floor((p / 100) * TICKS);
  $$('#ticks line').forEach((l, i) => l.classList.toggle('on', i < on));
}
function fmtShort(s) {
  if (s == null || !isFinite(s)) return '—';
  if (s < 5) return '< 5 s';
  if (s < 60) return `${Math.round(s)} s`;
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.round(s % 60)).padStart(2, '0')}`;
}
function resetProgress() {
  const fg = $('#ringFg');
  fg.style.transition = 'none';
  fg.style.strokeDashoffset = CIRC;
  void fg.getBoundingClientRect();
  fg.style.transition = '';
  setTicks(0);
  $('#pPct').textContent = '0';
  $('#barFill').style.width = '0%';
  $('#workTitle').textContent = 'PREPARANDO';
  $('#stSpeed').textContent = '—';
  $('#stEta').textContent = '—';
  $('#stPass').textContent = '1/1';
}

window.sjm.onProgress((d) => {
  const p = clamp(d.percent, 0, 100);
  $('#ringFg').style.strokeDashoffset = CIRC * (1 - p / 100);
  setTicks(p);
  $('#barFill').style.width = `${p}%`;
  $('#pPct').textContent = Math.floor(p);
  $('#workTitle').textContent = d.passes === 2 && d.pass === 1 ? 'ANALISANDO' : 'COMPRIMINDO';
  $('#stSpeed').textContent = d.speed && d.speed !== 'N/A' ? d.speed : '—';
  $('#stEta').textContent = fmtShort(d.eta);
  $('#stPass').textContent = `${d.pass}/${d.passes}`;
});

$('#btnCancel').addEventListener('click', () => { $('#workTitle').textContent = 'CANCELANDO'; window.sjm.cancel(); });

function countUp(el, to, fmt, ms = 1100) {
  const t0 = performance.now();
  const step = (now) => {
    const k = clamp((now - t0) / ms, 0, 1);
    const e = 1 - Math.pow(1 - k, 3);
    el.textContent = fmt(to * e);
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function confetti() {
  const box = $('#confetti');
  box.innerHTML = '';
  const colors = ['#ff2b3a', '#ff2b3a', '#c8081c', '#ffffff', '#7a0614'];
  for (let k = 0; k < 36; k++) {
    const i = document.createElement('i');
    const ang = (Math.PI * 2 * k) / 36 + Math.random() * 0.4;
    const dist = 140 + Math.random() * 190;
    i.style.setProperty('--x', `${Math.cos(ang) * dist}px`);
    i.style.setProperty('--y', `${Math.sin(ang) * dist * 0.8 + 70}px`);
    i.style.setProperty('--r', `${Math.random() * 720 - 360}deg`);
    i.style.background = colors[k % colors.length];
    i.style.animationDelay = `${Math.random() * 120}ms`;
    box.appendChild(i);
  }
}

window.sjm.onDone((d) => {
  S.busy = false;
  if (!d.ok) {
    show('screenEdit');
    if (!d.cancelled) toast('Não deu certo: ' + (d.error || 'erro desconhecido'));
    return;
  }
  S.outPath = d.output;
  $('#ringFg').style.strokeDashoffset = 0;
  setTicks(100);
  $('#barFill').style.width = '100%';
  $('#pPct').textContent = '100';
  const before = d.inSize, after = d.outSize;
  // compara com a parte do original que foi mantida (justo quando houve corte)
  const keptFrac = clamp(d.clipLen / S.info.duration, 0.0001, 1);
  const base = before * keptFrac;
  const saved = Math.round((1 - after / base) * 100);

  setTimeout(() => {
    show('screenDone');
    $('#dBefore').textContent = fmtSize(before);
    countUp($('#dAfter'), after, (v) => fmtSize(v), 1100);
    $('#dPath').textContent = d.output;
    $('#dPath').title = d.output;
    const trimmedNote = keptFrac < 0.995 ? '<span class="sub">comparado ao trecho original</span>' : '';
    if (saved > 0) {
      $('#doneTitle').textContent = 'PRONTO';
      $('#dSaved').innerHTML = `<span class="pct"><span id="pctN">0</span>%</span><span>MENOR${trimmedNote}</span>`;
      countUp($('#pctN'), saved, (v) => String(Math.round(v)), 1100);
      confetti();
    } else {
      $('#doneTitle').textContent = 'CONCLUÍDO';
      $('#dSaved').innerHTML = '<span>ESSE VÍDEO JÁ ESTAVA BEM OTIMIZADO<span class="sub">Tente “Menor tamanho” ou um tamanho exato menor.</span></span>';
    }
  }, 450);
});

$('#btnMin').addEventListener('click', () => window.sjm.win.minimise());
$('#btnMax').addEventListener('click', () => window.sjm.win.toggleMax());
$('#btnClose').addEventListener('click', () => window.sjm.win.close());

$('#btnOpenFolder').addEventListener('click', () => window.sjm.reveal(S.outPath));
$('#btnPlayOut').addEventListener('click', () => window.sjm.open(S.outPath));
$('#btnAgain').addEventListener('click', backHome);
$('#btnChange').addEventListener('click', backHome);

function backHome() {
  if (S.busy) return;
  setFullscreen(false);
  vid.pause(); vid.removeAttribute('src'); vid.load();
  S.info = null;
  show('screenHome');
}

/* ====================================================================
   Arrastar e soltar + abrir
   ==================================================================== */
$('#drop').addEventListener('click', async (e) => {
  if (e.target.closest('#loading')) return;
  const p = await window.sjm.pickFile();
  if (p) openPath(p);
});
$('#drop').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('#drop').click(); } });

let dragDepth = 0;
const veil = () => $('#dragVeil');
window.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; if (!S.busy) veil().classList.add('show'); });
window.addEventListener('dragleave', (e) => { e.preventDefault(); dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) veil().classList.remove('show'); });
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => { e.preventDefault(); dragDepth = 0; veil().classList.remove('show'); });
// No app para Windows, o caminho do arquivo arrastado chega pelo próprio programa
window.sjm.onFileDrop((paths) => {
  dragDepth = 0; veil().classList.remove('show');
  if (paths && paths[0]) openPath(paths[0]);
});

/* ====================================================================
   Início
   ==================================================================== */
(async function init() {
  loadPrefs();
  buildPresets();
  buildMbChips();
  setPills('#pHeight', S.height);
  setPills('#pCodec', S.codec);
  setPills('#pSpeed', S.speed);
  $('#cMute').checked = S.mute;
  setMb(S.mb);
  setMode(S.mode);
  updateDirLabel();

  const hw = await window.sjm.hw();
  S.hwInfo = hw;
  if (hw.available) {
    $('#lblHw').classList.remove('hidden');
    $('#hwText').textContent = `Usar placa de vídeo ${hw.label} (mais rápido)`;
    $('#cHw').checked = S.hw;
  } else S.hw = false;
})();
