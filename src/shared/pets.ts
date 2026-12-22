// The pets the owner can pick in Settings → Appearance: drawn in five greys, so the Factory can paint them in a task's
// colours.

export const PET_IDS = ['slime', 'puppy', 'kitten', 'slirdy', 'slosslady'] as const;
export type PetId = (typeof PET_IDS)[number];

export const PET_NAMES: Readonly<Record<PetId, string>> = {
  slime: 'Slime',
  puppy: 'Puppy',
  kitten: 'Kitten',
  slirdy: 'Slirdy',
  slosslady: 'Slosslady',
};

/**
 * The pets a key unlocks, by the SHA-256 (hex) of the key trimmed and lowercased. A pet listed here stays out of the
 * picker until its key is entered under Settings → Appearance → Pet. The hash only keeps a key from being read off the
 * code at a glance; it is not a secret.
 */
export const PET_KEYS: Readonly<Record<string, PetId>> = {
  '0edd78b6e6891813d7d59f41867f5fc9ec535f2fc6270d80e203450c56b997ff': 'slosslady',
};

/** Pets that need a key. */
export const LOCKED_PETS: ReadonlySet<PetId> = new Set(Object.values(PET_KEYS));

/** The pets the owner can pick: every pet that needs no key, and those `unlocked`, in PET_IDS order. */
export const availablePets = (unlocked: readonly PetId[]): PetId[] =>
  PET_IDS.filter((id) => !LOCKED_PETS.has(id) || unlocked.includes(id));
