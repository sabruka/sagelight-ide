import { useEffect, useState } from 'react';
import type { RowControls } from '@shared/domain';
import { sagelight } from '../../api';

/** What Intake reads from Settings. */
export interface IntakeSettings {
  /** Settings → Slack: Slack messages at or under this certainty stay out of the list. */
  slackThreshold: number;
  /** Settings → Intake row buttons. */
  rowControls: RowControls;
}

/** Used when settings fail to load, so Intake still opens; matches the stored defaults. */
const FALLBACK: IntakeSettings = {
  slackThreshold: 50,
  rowControls: { bump: true, park: true, pin: true, snooze: true },
};

/**
 * The settings Intake reads, once, when it opens. Null until they load. Intake remounts when the owner comes back from
 * Settings, so a change applies then, without a refresh.
 */
export function useIntakeSettings(): IntakeSettings | null {
  const [value, setValue] = useState<IntakeSettings | null>(null);
  useEffect(() => {
    let live = true;
    sagelight.settings.get().then(
      (settings) =>
        live && setValue({ slackThreshold: settings.slackCertaintyThreshold, rowControls: settings.rowControls }),
      () => live && setValue(FALLBACK),
    );
    return () => {
      live = false;
    };
  }, []);
  return value;
}
