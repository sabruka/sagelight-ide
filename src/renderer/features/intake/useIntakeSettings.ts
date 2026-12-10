import { useEffect, useState } from 'react';
import type { AppSettings, RowControls } from '@shared/domain';
import { sagelight } from '../../api';

/** What Intake reads from Settings. */
export interface IntakeSettings {
  /** Settings → Slack: Slack messages at or under this certainty stay out of the list. */
  slackThreshold: number;
  /** Settings → Intake row buttons. */
  rowControls: RowControls;
  /** The Jira site the API is set up for (`acme.atlassian.net`): site, email and token all saved. Null otherwise. */
  jiraSite: string | null;
}

/** Used when settings fail to load, so Intake still opens; matches the stored defaults. */
const FALLBACK: IntakeSettings = {
  slackThreshold: 50,
  rowControls: { bump: true, park: true, pin: true, snooze: true },
  jiraSite: null,
};

/** The host of the Jira site the API can call, or null while the site, email or token is missing. */
export function jiraApiSite({ hasJiraToken, jira }: Pick<AppSettings, 'hasJiraToken' | 'jira'>): string | null {
  if (!hasJiraToken || !jira.site || !jira.email) return null;
  try {
    return new URL(jira.site).host.toLowerCase();
  } catch {
    return null;
  }
}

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
        live &&
        setValue({
          slackThreshold: settings.slackCertaintyThreshold,
          rowControls: settings.rowControls,
          jiraSite: jiraApiSite(settings),
        }),
      () => live && setValue(FALLBACK),
    );
    return () => {
      live = false;
    };
  }, []);
  return value;
}
