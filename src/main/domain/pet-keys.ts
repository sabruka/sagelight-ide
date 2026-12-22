import { createHash } from 'node:crypto';
import { z } from 'zod';
import { PET_IDS, PET_KEYS, type PetId } from '@shared/pets';

/** Pets by the SHA-256 (hex) of the key that unlocks each, as PET_KEYS holds them. */
export type PetKeys = Readonly<Record<string, PetId>>;

/** The pet a key unlocks, or null: the key is trimmed and lowercased, then its SHA-256 is looked up in `keys`. */
export function petForKey(key: string, keys: PetKeys = PET_KEYS): PetId | null {
  const hash = createHash('sha256').update(key.trim().toLowerCase()).digest('hex');
  return Object.hasOwn(keys, hash) ? keys[hash]! : null;
}

const testKeys = z.record(z.string().regex(/^[0-9a-f]{64}$/), z.enum(PET_IDS));

/**
 * PET_KEYS plus the keys in `json` (SAGELIGHT_TEST_PET_KEYS, e2e only): an object from a SHA-256 to a pet, so a spec
 * unlocks a pet with a key it made up rather than the real one. Anything that doesn't parse adds nothing.
 */
export function petKeysWith(json: string | undefined): PetKeys {
  if (json === undefined) return PET_KEYS;
  try {
    return { ...testKeys.parse(JSON.parse(json)), ...PET_KEYS };
  } catch {
    return PET_KEYS;
  }
}
