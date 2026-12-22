import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSettings, PetUnlock } from '@shared/domain';
import { IPC } from '@shared/ipc';
import {
  PersistentSettingsStore,
  type KeyValueStore,
  type SecretCipher,
} from '../infra/settings/persistent-settings-store';
import { registerSettingsIpc } from './settings';

const handlers = new Map<string, (event: unknown, input: unknown) => unknown>();
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, input: unknown) => unknown) => handlers.set(channel, handler),
  },
  BrowserWindow: { fromWebContents: () => null },
}));

// A key made up here, unlocking Slosslady in this test's own table, so no test holds a real key.
const KEY = 'a test key';
const petKeys = { [createHash('sha256').update(KEY).digest('hex')]: 'slosslady' } as const;

// The keychain is never reached: these tests store no secrets.
const cipher: SecretCipher = {
  isEncryptionAvailable: () => false,
  encryptString: () => Buffer.from(''),
  decryptString: () => '',
};

let kv: KeyValueStore;

function setup() {
  const data = new Map<string, unknown>([['settings', { setupDone: true, pet: 'kitten' }]]);
  kv = { get: (k) => data.get(k), set: (k, v) => void data.set(k, v), delete: (k) => void data.delete(k) };
  registerSettingsIpc({
    settings: new PersistentSettingsStore(kv, cipher),
    checkPrerequisites: async () => [],
    testJira: async () => ({ ok: false, message: 'unused' }),
    petKeys,
  });
}

const call = (channel: string, input: unknown) => handlers.get(channel)!({}, input);
const unlock = (key: unknown) => call(IPC.settings.unlockPet, key) as PetUnlock;
/** What the next launch reads. */
const saved = () => new PersistentSettingsStore(kv, cipher).get();

describe('settings IPC: unlocking a pet', () => {
  beforeEach(() => {
    handlers.clear();
    setup();
  });

  it('turns away a wrong key and changes nothing', () => {
    expect(unlock('a test ke')).toEqual({ ok: false });
    expect(saved()).toMatchObject({ pet: 'kitten', unlockedPets: [] });
  });

  it("unlocks the key's pet, ignoring case and spaces, picks it, and keeps both for the next launch", () => {
    const result = unlock('  A Test KEY ');

    expect(result).toMatchObject({ ok: true, pet: 'slosslady' });
    expect((result as { settings: AppSettings }).settings).toMatchObject({
      pet: 'slosslady',
      unlockedPets: ['slosslady'],
    });
    expect(saved()).toMatchObject({ pet: 'slosslady', unlockedPets: ['slosslady'] });
  });

  it('unlocks the same pet twice without listing it twice', () => {
    unlock(KEY);
    call(IPC.settings.update, { pet: 'puppy' });
    expect(unlock(KEY)).toMatchObject({ ok: true, settings: { pet: 'slosslady', unlockedPets: ['slosslady'] } });
  });

  it('takes no unlocked pets from the renderer, and reads a locked pet it picks as None', () => {
    expect(() => call(IPC.settings.update, { unlockedPets: ['slosslady'] })).toThrow();
    expect(call(IPC.settings.update, { pet: 'slosslady' })).toMatchObject({ pet: null, unlockedPets: [] });
  });

  it('refuses a key that is not a string, or too long to be one', () => {
    expect(() => unlock(42)).toThrow();
    expect(() => unlock('x'.repeat(201))).toThrow();
  });
});
