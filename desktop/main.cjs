'use strict';
const { app, BrowserWindow, Menu, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { randomUUID } = require('node:crypto');

const mac = process.platform === 'darwin';
const entry = pathToFileURL(path.join(__dirname, '..', 'index.html')).href;
const project = { name: 'T-coil 方案', extensions: ['json'] };
const svg = { name: 'SVG 矢量图', extensions: ['svg'] };
const MiB = 1024 * 1024;
let mainWindow;

async function openProject(win) {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: '打开方案', properties: ['openFile'], filters: [project]
  });
  if (canceled) return null;
  if (path.extname(filePaths[0]).toLowerCase() !== '.json') throw Error('请选择 JSON 方案文件。');
  const file = await fs.open(filePaths[0], 'r');
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 40 * MiB) throw Error('请选择不超过 40 MB 的方案文件。');
    return (await file.readFile('utf8')).replace(/^\uFEFF/, '');
  } finally {
    await file.close();
  }
}

async function save(win, type, text, filename) {
  const extension = '.' + type.extensions[0];
  const limit = type === project ? 40 : 8;
  if (typeof text !== 'string' || !text || Buffer.byteLength(text) > limit * MiB) {
    throw Error(`文件内容为空或超过 ${limit} MB。`);
  }
  const defaultPath = typeof filename === 'string' && filename.endsWith(extension)
    ? path.basename(filename) : 'T-coil' + extension;
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: type === project ? '保存方案' : '导出 SVG', defaultPath, filters: [type]
  });
  if (canceled) return false;
  if (path.extname(filePath).toLowerCase() !== extension) throw Error(`请使用 ${extension} 扩展名。`);

  // Replace an existing file only after the complete new content is on disk.
  const temp = path.join(path.dirname(filePath), '.t-coil-' + randomUUID());
  try {
    await fs.writeFile(temp, text, { flag: 'wx' });
    await fs.rename(temp, filePath);
    return true;
  } catch (error) {
    if (error.code !== 'EEXIST') await fs.unlink(temp).catch(() => {});
    throw error;
  }
}

function connectFiles(win) {
  const contents = win.webContents;
  function handle(channel, operation) {
    contents.ipc.handle(channel, async (event, ...args) => {
      const frame = event.senderFrame;
      if (!frame || frame !== contents.mainFrame || frame.url.split('#')[0] !== entry) {
        throw Error('无法识别文件请求来源。');
      }
      try {
        return await operation(...args);
      } catch (error) {
        // Do not expose native filesystem paths to the renderer.
        if (error.code) throw Error('文件操作失败，请检查文件权限和可用空间。');
        throw error;
      }
    });
  }
  handle('project:open', () => openProject(win));
  handle('project:example', name => {
    if (!['ihp', 'sky130'].includes(name)) throw Error('未知示例。');
    return fs.readFile(path.join(__dirname, '..', 'examples', name, 'independent.json'), 'utf8');
  });
  handle('network:demo', rails => fs.readFile(path.join(__dirname, '..', 'examples',
    rails ? 'rails-demo.s5p' : 'layout-demo.s3p'), 'utf8'));
  handle('project:save', text => save(win, project, text));
  handle('chart:save', (text, filename) => save(win, svg, text, filename));
}

function showWindow() {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
    return mainWindow;
  }
  const win = new BrowserWindow({
    title: 'T-coil', width: 1360, height: 880, minWidth: 900, minHeight: 640,
    show: false, backgroundColor: '#ffffff',
    ...(mac && { titleBarStyle: 'hidden', trafficLightPosition: { x: 18, y: 20 } }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false, contextIsolation: true, sandbox: true
    }
  });
  mainWindow = win;
  win.on('closed', () => { mainWindow = null; });
  win.once('ready-to-show', () => win.show());
  const contents = win.webContents;
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-frame-navigate', event => event.preventDefault());
  contents.session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  contents.session.setPermissionCheckHandler(() => false);
  connectFiles(win);
  win.loadURL(entry).catch(() => {
    if (win.isDestroyed()) return;
    dialog.showErrorBox('T-coil', '未能加载主界面，请检查应用文件。');
    win.close();
  });
  return win;
}

function command(label, accelerator, action) {
  return { label, accelerator, click() {
    const contents = showWindow().webContents;
    const send = () => contents.send('menu:action', action);
    if (contents.isLoadingMainFrame()) contents.once('did-finish-load', send);
    else send();
  }};
}

function installMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ role: 'appMenu' }] : []),
    { label: '文件', submenu: [
      command('打开方案…', 'CmdOrCtrl+O', 'open'),
      command('保存方案…', 'CmdOrCtrl+S', 'save'),
      command('导出 SVG…', 'CmdOrCtrl+Shift+E', 'export'),
      command('导入 S 参数…', 'CmdOrCtrl+I', 'network'),
      { type: 'separator' }, { role: mac ? 'close' : 'quit' }
    ]},
    { role: 'editMenu', label: '编辑' },
    { label: '示例', submenu: [
      command('基础参数', undefined, 'reset'),
      command('终端位置对比', undefined, 'termination'),
      command('端口峰化', undefined, 'peak'),
      command('中点悬空对比', undefined, 'midpoint'),
      command('S 参数对比', undefined, 'demo'),
      { type: 'separator' },
      command('IHP · 版图 EM 对比', undefined, 'ihp'),
      command('SKY130 · 已知电阻拟合', undefined, 'sky130')
    ]},
    { label: '显示', submenu: [
      { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' },
      { type: 'separator' }, { role: 'togglefullscreen' }
    ]},
    { role: 'windowMenu', label: '窗口' }
  ]));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWindow);
  app.whenReady().then(() => {
    installMenu();
    showWindow();
    app.on('activate', showWindow);
  });
  app.on('window-all-closed', () => { if (!mac) app.quit(); });
}
