'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('sjm', {
  pickFile: () => ipcRenderer.invoke('pick-file'),
  pickDir: () => ipcRenderer.invoke('pick-dir'),
  pathFor: (file) => webUtils.getPathForFile(file),
  probe: (p) => ipcRenderer.invoke('probe', p),
  thumbs: (o) => ipcRenderer.invoke('thumbs', o),
  hw: () => ipcRenderer.invoke('hw'),
  start: (o) => ipcRenderer.invoke('start', o),
  cancel: () => ipcRenderer.invoke('cancel'),
  reveal: (p) => ipcRenderer.invoke('reveal', p),
  open: (p) => ipcRenderer.invoke('open', p),
  onProgress: (cb) => ipcRenderer.on('job:progress', (_e, d) => cb(d)),
  onDone: (cb) => ipcRenderer.on('job:done', (_e, d) => cb(d)),
});
