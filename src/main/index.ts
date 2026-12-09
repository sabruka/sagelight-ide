import { app, type BrowserWindow } from 'electron';
import { join } from 'node:path';
import { compose } from './composition';
import { appIconPath } from './paths';
import { ignoreBrokenPipes } from './platform/broken-pipe';
import { desktop } from './platform/desktop';
import { withToolFolders } from './platform/search-path';
import { runSelftest, selftestRequested } from './selftest';
import { createAppWindow } from './windows';

// Before anything logs: a closed launcher terminal must not turn every console line into an Uncaught Exception.
ignoreBrokenPipes([process.stdout, process.stderr]);

// Finder-launched apps get a minimal PATH; gh and claude must still resolve.
process.env.PATH = withToolFolders(process.env.PATH, process.platform);

// Lets e2e runs and selftests use a throwaway profile instead of the owner's real data. Otherwise the profile stays in
// the folder named after the app's first name, "Sagelight", so renaming it to "Sagelight IDE" kept the owner's data.
app.setPath('userData', process.env.SAGELIGHT_USER_DATA ?? join(app.getPath('appData'), 'Sagelight'));

// Background mode (tests, selftests, agents): never show a window, never take a Dock slot, never steal focus.
const background = process.env.SAGELIGHT_BACKGROUND === '1';
if (background && process.platform === 'darwin') app.setActivationPolicy('accessory');

/** Closing the main window quits, except on macOS. */
function createMainWindow(): BrowserWindow {
  const win = createAppWindow();
  win.once('ready-to-show', () => desktop.showWindow(win));
  win.on('closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
  return win;
}

void app.whenReady().then(() => {
  if (background) app.dock?.hide();
  // A dev run has no app bundle to take the icon from. Setting the Dock tile never activates the app.
  else if (!app.isPackaged) app.dock?.setIcon(appIconPath());
  const composition = compose();
  app.on('will-quit', () => composition.dispose());

  let main = createMainWindow();
  if (selftestRequested()) {
    runSelftest(main).catch((error: unknown) => {
      console.error('[selftest] ERROR', error);
      app.exit(1);
    });
  }

  // The Dock brings back a closed main window.
  app.on('activate', () => {
    if (main.isDestroyed()) main = createMainWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
