// The app's windows: the main window (Intake, Settings) and the terminal window. Both load the same renderer, which
// reads `?view=` to pick its UI. Each is created hidden; desktop.showWindow shows it, so background mode never does.

import { BrowserWindow, type BrowserWindowConstructorOptions } from 'electron';
import { join } from 'node:path';
import { appIconPath } from './paths';
import { desktop, isBackground } from './platform/desktop';

export type AppView = 'main' | 'terminal';

const OPTIONS: Record<AppView, BrowserWindowConstructorOptions> = {
  main: { title: 'Sagelight', width: 1280, height: 820, minWidth: 900, minHeight: 600 },
  terminal: { title: 'Sagelight Terminal', width: 1100, height: 700, minWidth: 480, minHeight: 240 },
};

export function createAppWindow(view: AppView): BrowserWindow {
  const background = isBackground();
  const win = new BrowserWindow({
    ...OPTIONS[view],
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

  // The window keeps its own title; the page's <title> is the main window's.
  win.on('page-title-updated', (event) => event.preventDefault());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void desktop.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event) => event.preventDefault());

  const query: Record<string, string> = view === 'main' ? {} : { view };
  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(`${process.env.ELECTRON_RENDERER_URL}?${new URLSearchParams(query)}`);
  } else void win.loadFile(join(import.meta.dirname, '../renderer/index.html'), { query });
  return win;
}
