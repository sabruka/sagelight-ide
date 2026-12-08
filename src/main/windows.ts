// The app's window (Intake, Settings). It is created hidden; desktop.showWindow shows it, so background mode never does.

import { BrowserWindow, type BrowserWindowConstructorOptions } from 'electron';
import { join } from 'node:path';
import { appIconPath } from './paths';
import { desktop, isBackground } from './platform/desktop';

const OPTIONS: BrowserWindowConstructorOptions = {
  title: 'Sagelight IDE',
  width: 1280,
  height: 820,
  minWidth: 900,
  minHeight: 600,
};

export function createAppWindow(): BrowserWindow {
  const background = isBackground();
  const win = new BrowserWindow({
    ...OPTIONS,
    show: false,
    paintWhenInitiallyHidden: true,
    focusable: !background,
    // Used on Windows and Linux. macOS takes its Dock icon from the app bundle, or from dock.setIcon in dev.
    icon: appIconPath(),
    backgroundColor: '#0a0a0a',
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: !background,
    },
  });

  // The window keeps its own title.
  win.on('page-title-updated', (event) => event.preventDefault());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void desktop.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event) => event.preventDefault());

  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void win.loadFile(join(import.meta.dirname, '../renderer/index.html'));
  return win;
}
