// The pets the owner can pick in Settings → Appearance: drawn in black, white and grey, so the Factory can paint the
// white and grey in a task's colours.

export const PET_IDS = ['slime', 'puppy', 'kitten', 'slirdy'] as const;
export type PetId = (typeof PET_IDS)[number];

export const PET_NAMES: Readonly<Record<PetId, string>> = {
  slime: 'Slime',
  puppy: 'Puppy',
  kitten: 'Kitten',
  slirdy: 'Slirdy',
};
