import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { appIconPath } from './paths';

const checkout = join(import.meta.dirname, '..', '..');
const app = vi.hoisted(() => ({ isPackaged: false, getAppPath: (): string => '' }));
vi.mock('electron', () => ({ app }));

describe('the app icon', () => {
  afterEach(() => {
    app.isPackaged = false;
  });

  it('is a 1024px PNG in the checkout on a dev run, for the Dock and the window', () => {
    app.getAppPath = () => checkout;

    const png = readFileSync(appIconPath());

    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1024, 1024]);
  });

  it('is the copy electron-builder ships beside the app when packaged', () => {
    app.isPackaged = true;
    Object.defineProperty(process, 'resourcesPath', { value: '/opt/Sagelight/resources', configurable: true });
    const config = parse(readFileSync(join(checkout, 'electron-builder.yml'), 'utf8')) as {
      extraResources: { from: string; to: string }[];
    };

    const shipped = config.extraResources.find(({ from }) => from === 'resources/icon.png');

    expect(shipped).toBeDefined();
    expect(appIconPath()).toBe(join('/opt/Sagelight/resources', shipped?.to ?? ''));
  });
});
