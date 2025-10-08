const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  setClickThrough: (enabled) => ipcRenderer.invoke('set-click-through', enabled),
  moveToCorner: (corner) => ipcRenderer.invoke('move-to-corner', corner),
  setExpanded: (expanded) => ipcRenderer.invoke('set-expanded', expanded),
  onToggleClickThrough: (cb) => ipcRenderer.on('toggle-click-through', cb),
  onToggleExpanded: (cb) => ipcRenderer.on('toggle-expanded', (_e, expanded) => cb(expanded))
});


