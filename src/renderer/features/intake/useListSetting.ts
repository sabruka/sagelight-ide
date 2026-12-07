import { useEffect, useState } from 'react';
import {
  FOCUS_IDS,
  INTAKE_GROUP_IDS,
  type AppSettings,
  type FocusId,
  type IntakeGroupId,
  type SettingsPatch,
} from '@shared/domain';
import { sagelight } from '../../api';
import { errorMessage } from '../../ui/remote';

export interface SettingError {
  /** "Couldn't save the focus" */
  title: string;
  message: string;
}

/** A setting that is a set of ids, kept in `order`. */
interface ListSetting<T extends string> {
  /** "the focus", for error titles. */
  name: string;
  order: readonly T[];
  read: (settings: AppSettings) => readonly T[];
  patch: (list: readonly T[]) => SettingsPatch;
}

const FOCUS: ListSetting<FocusId> = {
  name: 'the focus',
  order: FOCUS_IDS,
  read: (settings) => settings.focus,
  patch: (focus) => ({ focus }),
};

const COLLAPSED_GROUPS: ListSetting<IntakeGroupId> = {
  name: 'the collapsed groups',
  order: INTAKE_GROUP_IDS,
  read: (settings) => settings.collapsedGroups,
  patch: (collapsedGroups) => ({ collapsedGroups }),
};

/**
 * A set of ids Intake toggles, stored in settings so it survives a restart. `value` is null until it loads; a
 * failed load leaves it empty and reports why. A toggle shows at once and reverts if saving fails.
 */
function useListSetting<T extends string>({ name, order, read, patch }: ListSetting<T>) {
  const [value, setValue] = useState<readonly T[] | null>(null);
  const [error, setError] = useState<SettingError | null>(null);

  useEffect(() => {
    let live = true;
    sagelight.settings.get().then(
      (settings) => live && setValue((current) => current ?? read(settings)),
      (failure: unknown) => {
        if (!live) return;
        setValue((current) => current ?? []);
        setError({ title: `Couldn't load ${name}`, message: errorMessage(failure) });
      },
    );
    return () => {
      live = false;
    };
  }, [name, read]);

  const toggle = (id: T) => {
    const before = value ?? [];
    const next = order.filter((candidate) => (candidate === id) !== before.includes(candidate));
    setValue(next);
    setError(null);
    sagelight.settings.update(patch(next)).catch((failure: unknown) => {
      setValue(before);
      setError({ title: `Couldn't save ${name}`, message: errorMessage(failure) });
    });
  };

  return { value, toggle, error, dismissError: () => setError(null) };
}

/** The selected focuses, in FOCUS_IDS order. */
export const useFocus = () => useListSetting(FOCUS);

/** Intake groups the owner has collapsed. */
export const useCollapsedGroups = () => useListSetting(COLLAPSED_GROUPS);

/** `settings.sessionsEnabled`, read once. False until it loads, and if loading fails: sessions stay hidden. */
export function useSessionsEnabled(): boolean {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let live = true;
    sagelight.settings.get().then(
      (settings) => live && setEnabled(settings.sessionsEnabled),
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);
  return enabled;
}
