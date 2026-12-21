'use strict';
/**
 * Ponte entre a interface e o motor em Go.
 * - No app (Wails): chama os métodos Go diretamente (window.go.main.App).
 * - Em modo de desenvolvimento (cmd/devserver): usa HTTP + eventos SSE.
 */
(function () {
  // Em desenvolvimento a página vem de 127.0.0.1; no app vem de wails.localhost
  const DEV = /^(127\.0\.0\.1|localhost)$/.test(location.hostname);
  const wails = () => (!DEV && window.go && window.go.main && window.go.main.App) || null;
  const hasRuntime = () => !DEV && window.runtime && window.runtime.EventsOn;

  async function http(method, args) {
    const r = await fetch('/api/' + method, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
    return r.json();
  }
  const call = (method, ...args) => {
    const app = wails();
    return app ? app[method](...args) : http(method, args);
  };

  // Espera o runtime do Wails ficar pronto (ele é injetado antes dos nossos scripts, mas por garantia)
  function whenReady(fn, tries = 100) {
    if (DEV || hasRuntime() || tries <= 0) return fn();
    setTimeout(() => whenReady(fn, tries - 1), 50);
  }

  let es;
  function onEvent(name, cb) {
    whenReady(() => {
      if (hasRuntime()) return window.runtime.EventsOn(name, cb);
      if (!es) es = new EventSource('/events');
      es.addEventListener(name, (e) => cb(JSON.parse(e.data)));
    });
  }

  window.sjm = {
    pickFile: () => call('PickFile'),
    pickDir: () => call('PickDir'),
    probe: (p) => call('Probe', p),
    thumbs: (o) => call('Thumbs', o),
    hw: () => call('HW'),
    start: (o) => call('Start', o),
    cancel: () => call('Cancel'),
    reveal: (p) => call('Reveal', p),
    open: (p) => call('Open', p),
    onProgress: (cb) => onEvent('job:progress', cb),
    onDone: (cb) => onEvent('job:done', cb),
    win: {
      minimise: () => { if (hasRuntime()) window.runtime.WindowMinimise(); },
      toggleMax: () => { if (hasRuntime()) window.runtime.WindowToggleMaximise(); },
      close: () => { if (hasRuntime()) window.runtime.Quit(); },
      fullscreen: (on) => { if (hasRuntime()) (on ? window.runtime.WindowFullscreen() : window.runtime.WindowUnfullscreen()); },
    },
    onFileDrop: (cb) => whenReady(() => {
      if (window.runtime && window.runtime.OnFileDrop) window.runtime.OnFileDrop((x, y, paths) => cb(paths), false);
    }),
  };
})();
