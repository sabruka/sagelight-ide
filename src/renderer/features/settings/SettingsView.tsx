import { useRef, useState } from 'react';
import type { AppSettings, Prerequisite, SettingsPatch } from '@shared/domain';
import { sagelight } from '../../api';
import { currentTheme } from '../../theme/current-theme';
import { Button } from '../../ui/Button';
import { Icon } from '../../ui/Icon';
import { InlineError } from '../../ui/InlineError';
import { PageHeader } from '../../ui/PageHeader';
import { errorMessage, useRemote } from '../../ui/remote';
import { Switch } from '../../ui/Switch';
import { claudeUsageNote } from './cost';
import { Appearance } from './Appearance';
import { ApiKeyField, CustomCommandsEditor, WorkspaceMapEditor } from './editors';
import { Field, IntervalSelect, PathValue, Section, TextField } from './fields';

const loadSettings = () => sagelight.settings.get();
const loadPrerequisites = () => sagelight.settings.checkPrerequisites();

const PREREQUISITE_LABEL: Record<Prerequisite['id'], string> = { claude: 'Claude Code', gh: 'GitHub CLI (gh)' };
const FREE_INTERVALS = [1, 2, 5, 10, 15, 30, 60];
const CLAUDE_INTERVALS = [15, 30, 60, 120, 240];

export function SettingsView() {
  const { state, retry, replace } = useRemote(loadSettings);
  const saved = (settings: AppSettings) => {
    replace(settings);
    currentTheme.set(settings.theme);
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title="Settings" />
      <div className="min-h-0 flex-1 overflow-auto">
        <div className="mx-auto grid max-w-3xl gap-6 px-6 py-5">
          <Appearance onSaved={saved} />
          <Prerequisites />
          {state.status === 'loading' && <p className="text-meta text-fg-faint">Loading settings…</p>}
          {state.status === 'error' && (
            <InlineError title="Couldn't load settings" message={state.message} onRetry={retry} />
          )}
          {state.status === 'ready' && <SettingsForm settings={state.value} onSaved={saved} />}
        </div>
      </div>
    </div>
  );
}

/** Loads on its own, so a broken setup still shows what to fix. */
function Prerequisites() {
  const { state, reload, retry } = useRemote(loadPrerequisites);
  return (
    <Section
      title="Prerequisites"
      actions={
        <Button variant="ghost" icon="refresh" onClick={reload}>
          Check again
        </Button>
      }
    >
      {state.status === 'loading' && <p className="py-2.5 text-meta text-fg-faint">Checking…</p>}
      {state.status === 'error' && (
        <div className="py-2.5">
          <InlineError title="Couldn't check prerequisites" message={state.message} onRetry={retry} />
        </div>
      )}
      {state.status === 'ready' && (
        <ul className="grid">
          {state.value.map((check) => (
            <li
              key={check.id}
              aria-label={PREREQUISITE_LABEL[check.id]}
              className="flex items-start gap-2.5 border-b border-line-soft py-2.5 last:border-b-0"
            >
              <Icon
                name={check.ok ? 'check' : 'x'}
                size={14}
                className={`mt-[3px] ${check.ok ? 'text-good' : 'text-bad'}`}
              />
              <div className="grid gap-0.5">
                <span className="text-fg">
                  {PREREQUISITE_LABEL[check.id]} <span className="text-meta text-fg-muted">{check.detail}</span>
                </span>
                {check.fixHint && (
                  <span className="text-micro text-fg-faint">
                    Fix: <code className="rounded bg-canvas px-1 py-px font-mono text-warn">{check.fixHint}</code>
                  </span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

type SectionId = 'claude' | 'refresh' | 'github' | 'support' | 'on-call' | 'workspace' | 'agents' | 'notifications';

/** "a, #b,, c" -> ["a", "#b", "c"]. Main strips the `#`, so the saved list comes back clean. */
const splitNames = (text: string): string[] =>
  text
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);

/** A patch, or one built from the settings as the previous save left them, for a field beside others in one object. */
type Patch = SettingsPatch | ((current: AppSettings) => SettingsPatch);

function SettingsForm({ settings, onSaved }: { settings: AppSettings; onSaved: (settings: AppSettings) => void }) {
  const [error, setError] = useState<{ section: SectionId; message: string } | null>(null);
  // Saves run one at a time, each from the settings the one before returned: two quick edits in one object (On-Call
  // channels, then teams) would otherwise each copy the other's old value and the second would undo the first.
  const latest = useRef(settings);
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  /** Every change goes through here; the returned settings replace the shown ones. */
  const save = (section: SectionId, change: (current: AppSettings) => Promise<AppSettings>): Promise<boolean> => {
    const saved = queue.current.then(async () => {
      try {
        latest.current = await change(latest.current);
        onSaved(latest.current);
        setError(null);
        return true;
      } catch (failure) {
        setError({ section, message: errorMessage(failure) });
        return false;
      }
    });
    queue.current = saved;
    return saved;
  };
  const update = (section: SectionId, patch: Patch) =>
    save(section, (current) => sagelight.settings.update(typeof patch === 'function' ? patch(current) : patch));
  const pickFolder = (section: SectionId) => async (): Promise<string | null> => {
    try {
      return await sagelight.settings.pickFolder();
    } catch (failure) {
      setError({ section, message: errorMessage(failure) });
      return null;
    }
  };
  const pickInto = (section: SectionId, patch: (path: string) => SettingsPatch) => async () => {
    const path = await pickFolder(section)();
    if (path) await update(section, patch(path));
  };
  const sectionProps = (section: SectionId) => ({
    error: error?.section === section ? error.message : null,
    onDismissError: () => setError(null),
  });
  const { models, autoRefresh, onCall } = settings;
  const channels = onCall.channels.join(', ');
  const teams = onCall.teams.join(', ');
  const ignoredReviewers = settings.ignoredReviewers.join(', ');
  const reviewChannels = settings.support.channels.join(', ');

  return (
    <>
      <Section title="Claude" {...sectionProps('claude')}>
        <Field label="API key" description="Optional. Stored with the OS keychain; never shown again.">
          <ApiKeyField
            hasApiKey={settings.hasApiKey}
            onSave={(key) => save('claude', () => sagelight.settings.setApiKey(key))}
          />
        </Field>
        <Field label="Source model" description="Runs the Jira, Slack and alert scouts.">
          <TextField
            key={models.fetch}
            label="Source model"
            value={models.fetch}
            onCommit={(fetch) => void update('claude', (current) => ({ models: { ...current.models, fetch } }))}
            className="w-64 font-mono"
          />
        </Field>
        <Field label="Ranking model" description="Ranks the inbox and reads your feedback.">
          <TextField
            key={models.rank}
            label="Ranking model"
            value={models.rank}
            onCommit={(rank) => void update('claude', (current) => ({ models: { ...current.models, rank } }))}
            className="w-64 font-mono"
          />
        </Field>
      </Section>

      <Section title="Auto-refresh" {...sectionProps('refresh')}>
        <Field label="GitHub" description="Reads through gh. No Claude usage.">
          <IntervalSelect
            label="GitHub auto-refresh"
            value={autoRefresh.free}
            options={FREE_INTERVALS}
            onChange={(free) =>
              void update('refresh', (current) => ({ autoRefresh: { ...current.autoRefresh, free } }))
            }
          />
        </Field>
        <Field label="Jira, Slack, alerts and ranking" description="Runs the Claude scouts, then re-ranks everything.">
          <IntervalSelect
            label="Claude auto-refresh"
            value={autoRefresh.claude}
            options={CLAUDE_INTERVALS}
            onChange={(claude) =>
              void update('refresh', (current) => ({ autoRefresh: { ...current.autoRefresh, claude } }))
            }
          />
          <span className={`text-micro ${settings.hasApiKey ? 'text-warn/80' : 'text-fg-muted'}`}>
            {claudeUsageNote(settings.hasApiKey, autoRefresh.claude)}
          </span>
        </Field>
      </Section>

      <Section title="GitHub" {...sectionProps('github')}>
        <Field
          label="Ignore reviews from"
          description="Their approvals don't count: a PR only they approved is not ready to merge. GitHub logins, comma-separated."
        >
          <TextField
            key={ignoredReviewers}
            label="Ignore reviews from"
            value={ignoredReviewers}
            placeholder="auto-approver"
            onCommit={(text) => void update('github', { ignoredReviewers: splitNames(text) })}
            className="w-full font-mono"
          />
        </Field>
      </Section>

      <Section title="Support" {...sectionProps('support')}>
        <Field
          label="Review channels"
          description="Requests for a review here show under the Support focus after a Claude refresh, as do DMs and mentions asking for one. Channel names or ids, comma-separated."
        >
          <TextField
            key={reviewChannels}
            label="Review channels"
            value={reviewChannels}
            placeholder="team-reviews"
            onCommit={(text) => void update('support', { support: { channels: splitNames(text) } })}
            className="w-full font-mono"
          />
        </Field>
      </Section>

      <Section title="On-Call" {...sectionProps('on-call')}>
        <Field
          label="Slack channels"
          description="Unanswered questions here show under the On-Call focus. Comma-separated; a leading # is fine."
        >
          <TextField
            key={channels}
            label="On-call Slack channels"
            value={channels}
            placeholder="ask-my-team"
            onCommit={(text) =>
              void update('on-call', (current) => ({ onCall: { ...current.onCall, channels: splitNames(text) } }))
            }
            className="w-full font-mono"
          />
        </Field>
        <Field
          label="Teams"
          description="Datadog team tags and Sentry teams, comma-separated. Their alerts show under On-Call after a Claude refresh."
        >
          <TextField
            key={teams}
            label="On-call teams"
            value={teams}
            placeholder="my-team"
            onCommit={(text) =>
              void update('on-call', (current) => ({ onCall: { ...current.onCall, teams: splitNames(text) } }))
            }
            className="w-full font-mono"
          />
        </Field>
      </Section>

      <Section title="Workspace" {...sectionProps('workspace')}>
        <Field label="Projects folder" description="Where your clones live. Start tries <folder>/<repo> first.">
          <PathValue path={settings.projectsDir} empty="Not set" />
          <Button icon="folder" onClick={() => void pickInto('workspace', (projectsDir) => ({ projectsDir }))()}>
            Choose…
          </Button>
          {settings.projectsDir && (
            <Button variant="ghost" onClick={() => void update('workspace', { projectsDir: null })}>
              Clear
            </Button>
          )}
        </Field>
        <Field label="Workspace map" description="A GitHub repo or Jira project key, and the folder to open it in.">
          <WorkspaceMapEditor
            map={settings.workspaceMap}
            onSave={(workspaceMap) => update('workspace', { workspaceMap })}
            pickFolder={pickFolder('workspace')}
          />
        </Field>
      </Section>

      <Section title="Agents and terminal" {...sectionProps('agents')}>
        <Field label="Agents folder" description="Markdown agent definitions. Point it at a git repo to version them.">
          <PathValue path={settings.agentsDir} empty="Default: the app data folder" />
          <Button icon="folder" onClick={() => void pickInto('agents', (agentsDir) => ({ agentsDir }))()}>
            Choose…
          </Button>
          {settings.agentsDir && (
            <Button variant="ghost" onClick={() => void update('agents', { agentsDir: null })}>
              Use default
            </Button>
          )}
        </Field>
        <Field label="Custom commands" description="Extra entries in the terminal's new-tab menu.">
          <CustomCommandsEditor
            commands={settings.customCommands}
            onSave={(customCommands) => update('agents', { customCommands })}
          />
        </Field>
      </Section>

      <Section title="Notifications" {...sectionProps('notifications')}>
        <Field label="Session alerts" description="OS notifications and a Dock badge when a session needs you.">
          <Switch
            checked={settings.notifications}
            label={settings.notifications ? 'Notifications on' : 'Notifications off'}
            onChange={(notifications) => void update('notifications', { notifications })}
          />
          <span className="text-meta text-fg-muted">{settings.notifications ? 'On' : 'Off'}</span>
        </Field>
      </Section>
    </>
  );
}
