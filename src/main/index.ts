import { app, BrowserWindow } from 'electron';
import { join } from 'node:path';
import { compose } from './composition';
import { appIconPath } from './paths';
import { desktop } from './platform/desktop';
import { withToolFolders } from './platform/search-path';
import { runSelftest, selftestRequested } from './selftest';

// Finder-launched apps get a minimal PATH; gh and claude must still resolve.
process.env.PATH = withToolFolders(process.env.PATH, process.platform);

// Lets e2e runs and selftests use a throwaway profile instead of the owner's real data.
if (process.env.SAGELIGHT_USER_DATA) app.setPath('userData', process.env.SAGELIGHT_USER_DATA);

// Background mode (tests, selftests, agents): never show a window, never take a Dock slot, never steal focus.
const background = process.env.SAGELIGHT_BACKGROUND === '1';
if (background && process.platform === 'darwin') app.setActivationPolicy('accessory');

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    show: false,
    paintWhenInitiallyHidden: true,
    focusable: !background,
    title: 'Sagelight',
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

  if (!background) win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void desktop.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event) => event.preventDefault());

  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void win.loadFile(join(import.meta.dirname, '../renderer/index.html'));
  return win;
}

void app.whenReady().then(() => {
  if (background) app.dock?.hide();
  // A dev run has no app bundle to take the icon from. Setting the Dock tile never activates the app.
  else if (!app.isPackaged) app.dock?.setIcon(appIconPath());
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
