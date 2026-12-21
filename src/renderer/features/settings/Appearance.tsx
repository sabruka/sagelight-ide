import { useEffect, useState } from 'react';
import { PETS_SHOWN, THEME_IDS, type AppSettings, type ItemKind, type PetSummary, type ThemeId } from '@shared/domain';
import { sagelight } from '../../api';
import { useCurrentTheme } from '../../theme/current-theme';
import { THEMES } from '../../theme/themes';
import { Icon } from '../../ui/Icon';
import { errorMessage } from '../../ui/remote';
import { TONE_BADGE, type Tone } from '../../ui/tone';
import { KIND_PRESENTATION } from '../intake/presentation';
import { useCurrentPet } from '../pet/current-pet';
import { Field, inputClass, Section } from './fields';

/** A card per theme. Picking one saves it, and the app switches when the save succeeds. */
export function Appearance({ onSaved }: { onSaved: (settings: AppSettings) => void }) {
  const current = useCurrentTheme();
  const [error, setError] = useState<string | null>(null);

  const save = async (patch: { theme: ThemeId } | { pet: string | null }) => {
    try {
      onSaved(await sagelight.settings.update(patch));
      setError(null);
    } catch (failure) {
      setError(errorMessage(failure));
    }
  };

  return (
    <Section title="Appearance" error={error} onDismissError={() => setError(null)}>
      <div role="radiogroup" aria-label="Theme" className="grid grid-cols-2 gap-3 py-3">
        {THEME_IDS.map((id) => {
          const checked = id === current;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={checked}
              aria-label={THEMES[id].label}
              onClick={() => void save({ theme: id })}
              className={`grid gap-1.5 rounded-md p-2 text-left ring-inset transition-colors ${
                checked ? 'bg-raised ring-2 ring-accent-500' : 'ring-1 ring-line-soft hover:bg-hover'
              }`}
            >
              <ThemePreview id={id} />
              <span className="flex items-center gap-1.5 pt-0.5">
                <span className="font-display font-semibold text-fg-strong">{THEMES[id].label}</span>
                {checked && <Icon name="check" size={12} className="text-accent-300" />}
              </span>
              <span className="text-micro text-fg-muted">{THEMES[id].blurb}</span>
            </button>
          );
        })}
      </div>
      {PETS_SHOWN ? <PetPicker onPick={(pet) => void save({ pet })} /> : <PetsComingSoon />}
    </Section>
  );
}

/** In place of the picker while pets are off (`PETS_SHOWN`). */
function PetsComingSoon() {
  return (
    <div
      role="note"
      aria-label="Pets"
      className="mb-3 flex items-center gap-2 rounded-md px-3 py-2 ring-1 ring-line-soft ring-inset"
    >
      <span className="font-display font-semibold text-fg-strong">Pets</span>
      <span className="rounded-sm bg-accent-600 px-1.5 text-micro text-on-accent">Coming Soon!</span>
    </div>
  );
}

/** Every VPet found, read when Settings opens; picking one shows it in the top bar. */
function PetPicker({ onPick }: { onPick: (pet: string | null) => void }) {
  const current = useCurrentPet();
  const [found, setFound] = useState<{ folder: string; pets: PetSummary[] } | null>(null);
  useEffect(() => {
    sagelight.pets.list().then(setFound, () => setFound({ folder: '', pets: [] }));
  }, []);
  const known = found?.pets.some((pet) => pet.id === current) ?? true;
  return (
    <Field
      label="Pet"
      description={
        found?.folder
          ? `A VPet in the top bar, doing something new every few seconds. Add your own pets and actions as <VPET>_<ACTION>_<FRAME>.png files in ${found.folder}.`
          : 'A VPet in the top bar, doing something new every few seconds.'
      }
    >
      <select
        aria-label="Pet"
        value={current ?? ''}
        onChange={(event) => onPick(event.target.value === '' ? null : event.target.value)}
        className={`${inputClass} w-64 pr-1`}
      >
        <option value="">None</option>
        {found?.pets.map((pet) => (
          <option key={pet.id} value={pet.id}>
            {pet.name}
          </option>
        ))}
        {!known && current && <option value={current}>{current.toUpperCase()} (missing)</option>}
      </select>
    </Field>
  );
}

const PREVIEW_ROWS: readonly { kind: ItemKind; title: string; tone: Tone; badge: string }[] = [
  { kind: 'github-pr', title: 'Retry the flaky upload', tone: 'good', badge: 'CI passing' },
  { kind: 'jira', title: 'Fix the login redirect', tone: 'bad', badge: 'CI failing' },
  { kind: 'slack', title: 'Deploy window question', tone: 'info', badge: 'changed' },
];

/** A thumbnail of the app drawn with the theme's own tokens: the cards are live, not pictures. */
function ThemePreview({ id }: { id: ThemeId }) {
  return (
    <div
      data-theme={id}
      data-screen
      aria-hidden="true"
      className="relative flex h-25 flex-col overflow-hidden rounded bg-canvas font-sans text-[10px] leading-[15px] text-fg ring-1 ring-line"
    >
      <div
        data-surface="chrome"
        className="flex shrink-0 items-stretch gap-2.5 border-b border-line-soft bg-panel px-1.5"
      >
        <span className="py-0.5 font-brand font-semibold text-fg-strong">Sagelight</span>
        <span className="relative py-0.5 text-fg-strong">
          Intake
          <span className="absolute inset-x-0 bottom-0 h-px bg-accent-400" />
        </span>
        <span className="py-0.5 text-fg-muted">Settings</span>
      </div>
      <div data-surface="page" className="flex min-h-0 flex-1 flex-col">
        <div className="flex items-center gap-1 border-b border-line-soft bg-panel px-1.5 py-0.5">
          <span className="font-display font-semibold text-fg-strong">Intake</span>
          <span className="ml-auto rounded-sm bg-accent-600 px-1 text-on-accent">Refresh</span>
        </div>
        {PREVIEW_ROWS.map((row, index) => (
          <div
            key={row.kind}
            className={`relative flex items-center gap-1 border-b border-line-soft py-0.5 pr-1 pl-1.5 ${index === 0 ? 'bg-raised' : ''}`}
          >
            {index === 0 && <span className="absolute inset-y-0 left-0 w-0.5 bg-accent-400" />}
            <span className={`shrink-0 rounded-sm px-1 ring-1 ring-inset ${KIND_PRESENTATION[row.kind].accent}`}>
              {KIND_PRESENTATION[row.kind].label}
            </span>
            <span className="min-w-0 truncate text-fg-strong">{row.title}</span>
            <span className={`ml-auto shrink-0 rounded-sm px-1 ring-1 ring-inset ${TONE_BADGE[row.tone]}`}>
              {row.badge}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
