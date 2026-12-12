'use strict'

const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('amethExternal', {
  startDrag: () => ipcRenderer.send('external:drag-start'),
  endDrag: () => ipcRenderer.send('external:drag-end'),
  setInteractive: (on) => ipcRenderer.send('external:set-interactive', !!on),
  notifyMouse: () => ipcRenderer.send('external:mouse-inside'),
  setContentBox: (box) => ipcRenderer.send('external:content-box', box),
  resize: (width, height) => ipcRenderer.invoke('external:resize', width, height),
  restart: () => ipcRenderer.invoke('external:restart'),
  close: () => ipcRenderer.send('external:close'),
  openSettings: () => ipcRenderer.invoke('external:open-settings'),
  log: (message) => ipcRenderer.send('external:log', String(message)),
})