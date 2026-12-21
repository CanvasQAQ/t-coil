'use strict';
const { contextBridge, ipcRenderer } = require('electron');

// Also keep internal navigations (e.g. about:blank) from replacing the editor.
window.navigation.addEventListener('navigate', event => {
  if (event.cancelable && !event.destination.sameDocument && event.destination.url !== location.href) {
    event.preventDefault();
  }
});

contextBridge.exposeInMainWorld('desktop', {
  platform: process.platform,
  openProject: () => ipcRenderer.invoke('project:open'),
  exampleProject: name => ipcRenderer.invoke('project:example', name),
  demoNetwork: rails => ipcRenderer.invoke('network:demo',rails===true),
  saveProject: text => ipcRenderer.invoke('project:save', text),
  saveSvg: (text, filename) => ipcRenderer.invoke('chart:save', text, filename),
  onAction(listener) {
    const receive = (_event, action) => listener(action);
    ipcRenderer.on('menu:action', receive);
    return () => { ipcRenderer.off('menu:action', receive); };
  }
});
