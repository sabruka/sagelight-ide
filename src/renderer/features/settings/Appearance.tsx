import { useCallback, useState, type FormEvent } from 'react';
import { THEME_IDS, type AppSettings, type ItemKind, type ThemeId } from '@shared/domain';
import { availablePets, PET_NAMES, type PetId } from '@shared/pets';
import { sagelight } from '../../api';
import { useCurrentTheme } from '../../theme/current-theme';
import { THEMES } from '../../theme/themes';
import { Button } from '../../ui/Button';
import { Icon } from '../../ui/Icon';
import { Menu } from '../../ui/Menu';
import { Popover } from '../../ui/Popover';
import { errorMessage } from '../../ui/remote';
import { TONE_BADGE, type Tone } from '../../ui/tone';
import { KIND_PRESENTATION } from '../intake/presentation';
import { useCurrentPet } from '../pet/current-pet';
import { PetFigure, useFrame } from '../pet/figures';
import { Field, inputClass, Section } from './fields';

interface AppearanceProps {
  /** The locked pets a key has unlocked; none until settings load. */
  unlockedPets: readonly PetId[];
  onSaved: (settings: AppSettings) => void;
}

/** A card per theme, then the pet. Picking either saves it, and the app switches when the save succeeds. */
export function Appearance({ unlockedPets, onSaved }: AppearanceProps) {
  const current = useCurrentTheme();
  const [error, setError] = useState<string | null>(null);

  const save = async (patch: { theme: ThemeId } | { pet: PetId | null }) => {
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
      <Field
        label="Pet"
        description="In the window's corner it plays while an agent works, sleeps once you've been away five minutes, and idles otherwise; click it to play. In the Factory it carries your tasks, slime with None."
      >
        <PetPicker pets={availablePets(unlockedPets)} onPick={(pet) => void save({ pet })} />
        <PetKey onUnlocked={onSaved} />
      </Field>
    </Section>
  );
}

const nameOf = (pet: PetId | null): string => (pet === null ? 'None' : PET_NAMES[pet]);

/** A pet idling in greyscale, or None's cross, at thumbnail size. */
function PetThumb({ pet, frame }: { pet: PetId | null; frame: 0 | 1 }) {
  if (pet !== null) return <PetFigure pet={pet} pose="idle" frame={frame} size={28} />;
  return (
    <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center text-fg-faint">
      <Icon name="x" size={14} />
    </span>
  );
}

/** A dropdown of None and each pet the owner can pick, each idling in greyscale. */
function PetPicker({ pets, onPick }: { pets: readonly PetId[]; onPick: (pet: PetId | null) => void }) {
  const current = useCurrentPet();
  const frame = useFrame();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return (
    <Popover
      open={open}
      onClose={close}
      align="start"
      anchor={
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={`Pet: ${nameOf(current)}`}
          onClick={() => setOpen((shown) => !shown)}
          className="inline-flex h-8 w-44 items-center gap-1.5 rounded bg-canvas pr-2 pl-1 text-meta text-fg-strong ring-1 ring-line outline-none hover:bg-hover focus-visible:ring-accent-500"
        >
          <PetThumb pet={current} frame={frame} />
          <span className="min-w-0 flex-1 truncate text-left">{nameOf(current)}</span>
          <Icon name="chevron-down" size={12} className="text-fg-muted" />
        </button>
      }
    >
      <Menu
        label="Pet"
        items={[null, ...pets].map((pet) => ({
          id: pet ?? 'none',
          label: nameOf(pet),
          graphic: <PetThumb pet={pet} frame={frame} />,
          checked: pet === current,
          onSelect: () => {
            close();
            onPick(pet);
          },
        }))}
      />
    </Popover>
  );
}

/** A box for a key that unlocks a hidden pet. Main checks it; a wrong key says so without naming any pet. */
function PetKey({ onUnlocked }: { onUnlocked: (settings: AppSettings) => void }) {
  const [key, setKey] = useState('');
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    try {
      const result = await sagelight.settings.unlockPet(key);
      if (!result.ok) {
        setNote({ ok: false, text: "That key doesn't unlock anything." });
        return;
      }
      onUnlocked(result.settings);
      setKey('');
      setNote({ ok: true, text: `Unlocked ${PET_NAMES[result.pet]}` });
    } catch (failure) {
      setNote({ ok: false, text: errorMessage(failure) });
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)} className="flex w-full items-center gap-2">
      <input
        aria-label="Pet key"
        value={key}
        onChange={(event) => {
          setKey(event.target.value);
          setNote(null);
        }}
        placeholder="Have a key? Unlock a pet"
        maxLength={200}
        spellCheck={false}
        autoComplete="off"
        aria-invalid={note?.ok === false}
        className={`${inputClass} w-44 aria-invalid:ring-bad/60`}
      />
      <Button type="submit" icon="key" disabled={key.trim() === ''}>
        Unlock
      </Button>
      {note && (
        <span role="status" className={`text-meta ${note.ok ? 'text-good' : 'text-bad'}`}>
          {note.text}
        </span>
      )}
    </form>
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
