import { app, BrowserWindow, shell } from 'electron';
import { join } from 'node:path';
import { compose } from './composition';
import { runSelftest, selftestRequested } from './selftest';

// Lets e2e runs and selftests use a throwaway profile instead of the owner's real data.
if (process.env.SAGELIGHT_USER_DATA) app.setPath('userData', process.env.SAGELIGHT_USER_DATA);

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'Sagelight',
    backgroundColor: '#0a0a0a',
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event) => event.preventDefault());

  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void win.loadFile(join(import.meta.dirname, '../renderer/index.html'));
  return win;
}

void app.whenReady().then(() => {
  const composition = compose();
  app.on('will-quit', () => composition.dispose());

  const win = createWindow();
  if (selftestRequested()) {
    runSelftest(win).catch((error: unknown) => {
      console.error('[selftest] ERROR', error);
      app.exit(1);
    });
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
