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
  openDsh: () => ipcRenderer.invoke('external:open-dsh'),
  openSettings: () => ipcRenderer.invoke('external:open-settings'),
  getDshState: () => ipcRenderer.invoke('external:get-dsh-state'),
  onDshState: (callback) => {
    const listener = (event, state) => {
      try { if (typeof callback === 'function') callback(String(state || '')) } catch (err) {}
    }
    ipcRenderer.on('external:dsh-state', listener)
    return () => ipcRenderer.removeListener('external:dsh-state', listener)
  },
  log: (message) => ipcRenderer.send('external:log', String(message)),
})