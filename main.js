const { app, BrowserWindow, globalShortcut, ipcMain, Menu } = require('electron');
const path = require('path');

let mainWindow;
let isExpanded = false;

function createWindow() {
  const { width, height } = require('electron').screen.getPrimaryDisplay().workAreaSize;

  mainWindow = new BrowserWindow({
    width: Math.round(Math.min(600, width * 0.45)),
    height: 450,
    x: width - Math.round(Math.min(600, width * 0.45)) - 20,
    y: 20,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: false,
    resizable: true,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      devTools: true
    }
  });

  mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  mainWindow.setAlwaysOnTop(true, 'screen-saver');

  mainWindow.loadFile('index.html');

  // Disable default menu
  Menu.setApplicationMenu(null);

  mainWindow.on('closed', () => { mainWindow = null; });
}

app.whenReady().then(() => {
  createWindow();

  // Global shortcut to toggle click-through
  globalShortcut.register('CommandOrControl+Shift+O', () => {
    mainWindow.webContents.send('toggle-click-through');
  });

  // Global shortcut to expand/collapse UI
  globalShortcut.register('CommandOrControl+Shift+E', () => {
    isExpanded = !isExpanded;
    mainWindow.webContents.send('toggle-expanded', isExpanded);
  });

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', function () {
  if (process.platform !== 'darwin') app.quit();
});

// IPC for window controls
ipcMain.handle('set-click-through', (_e, enabled) => {
  if (!mainWindow) return;
  mainWindow.setIgnoreMouseEvents(Boolean(enabled), { forward: true });
});

ipcMain.handle('move-to-corner', (_e, corner) => {
  if (!mainWindow) return;
  const { width, height } = require('electron').screen.getPrimaryDisplay().workAreaSize;
  const [w, h] = mainWindow.getSize();
  const margin = 20;
  const positions = {
    'top-left': [margin, margin],
    'top-right': [width - w - margin, margin],
    'bottom-left': [margin, height - h - margin],
    'bottom-right': [width - w - margin, height - h - margin]
  };
  const pos = positions[corner] || positions['top-right'];
  mainWindow.setPosition(pos[0], pos[1]);
});

ipcMain.handle('set-expanded', (_e, expanded) => {
  if (!mainWindow) return;
  isExpanded = !!expanded;
  const { width, height } = require('electron').screen.getPrimaryDisplay().workAreaSize;
  if (isExpanded) {
    // Larger window to show full UI
    const W = Math.min(960, Math.round(width * 0.6));
    const H = Math.min(720, Math.round(height * 0.8));
    mainWindow.setSize(W, H);
  } else {
    // Compact overlay size
    const W = Math.min(520, Math.round(width * 0.35));
    const H = 260;
    mainWindow.setSize(W, H);
  }
});


