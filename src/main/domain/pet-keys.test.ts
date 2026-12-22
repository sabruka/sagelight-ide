import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { availablePets, LOCKED_PETS, PET_IDS, PET_KEYS } from '@shared/pets';
import { petForKey, petKeysWith } from './pet-keys';

// A key made up here, so no test holds a real one.
const KEY = 'open sesame';
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const keys = { [sha256(KEY)]: 'kitten' } as const;

describe('petForKey', () => {
  it('finds the pet a key unlocks, ignoring case and surrounding spaces', () => {
    expect(petForKey(KEY, keys)).toBe('kitten');
    expect(petForKey('  Open SESAME \n', keys)).toBe('kitten');
  });

  it('finds nothing for any other key, a blank one, or a key that is itself a hash in the table', () => {
    expect(petForKey('open sesam', keys)).toBeNull();
    expect(petForKey('opensesame', keys)).toBeNull();
    expect(petForKey('', keys)).toBeNull();
    expect(petForKey(sha256(KEY), keys)).toBeNull();
    expect(petForKey('constructor', keys)).toBeNull();
  });

  it('checks against the committed keys by default, which are SHA-256 hashes of pets that exist', () => {
    expect(petForKey(KEY)).toBeNull();
    expect(Object.keys(PET_KEYS).length).toBeGreaterThan(0);
    for (const [hash, pet] of Object.entries(PET_KEYS)) {
      expect(hash).toMatch(/^[0-9a-f]{64}$/);
      expect(PET_IDS).toContain(pet);
    }
  });
});

describe('locked pets', () => {
  it('keeps Slosslady out of the picker until she is unlocked', () => {
    expect(LOCKED_PETS).toEqual(new Set(['slosslady']));
    expect(availablePets([])).toEqual(['slime', 'puppy', 'kitten', 'slirdy']);
    expect(availablePets(['slosslady'])).toEqual(['slime', 'puppy', 'kitten', 'slirdy', 'slosslady']);
  });
});

describe('petKeysWith', () => {
  it('adds the keys an e2e run passes to the committed ones', () => {
    const added = petKeysWith(JSON.stringify(keys));
    expect(petForKey(KEY, added)).toBe('kitten');
    expect(added).toMatchObject(PET_KEYS);
  });

  it('adds nothing when the variable is unset or does not parse', () => {
    for (const json of [undefined, '', 'not json', '{"abc":"kitten"}', JSON.stringify({ [sha256(KEY)]: 'dragon' })]) {
      expect(petKeysWith(json)).toEqual(PET_KEYS);
    }
  });
});
