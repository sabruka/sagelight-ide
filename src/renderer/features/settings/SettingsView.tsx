import { IDE_STATUSES, IDE_STATUS_LABEL, type IdeStatus } from '@shared/statuses';
import { useRef, useState } from 'react';
import { JIRA_SITE, TERMINAL_APPS, type AppSettings, type RowControls, type SettingsPatch } from '@shared/domain';
import { sagelight } from '../../api';
import { currentTheme } from '../../theme/current-theme';
import { currentPet } from '../pet/current-pet';
import { Button } from '../../ui/Button';
import { Icon } from '../../ui/Icon';
import { InlineError } from '../../ui/InlineError';
import { PageHeader } from '../../ui/PageHeader';
import { errorMessage, useRemote } from '../../ui/remote';
import { Segmented } from '../../ui/Segmented';
import { Switch } from '../../ui/Switch';
import { TERMINAL_APP_LABEL } from '../intake/item-launch';
import { claudeUsageNote } from './cost';
import { Appearance } from './Appearance';
import { ApiKeyField, PriorityListEditor, WorkspaceMapEditor } from './editors';
import { JiraSettings } from './JiraSettings';
import { PREREQUISITE_LABEL } from './prerequisite-labels';
import { setupGate } from '../setup/setup-gate';
import { Field, IntervalSelect, ModelSelect, Section, TextField } from './fields';

const loadSettings = () => sagelight.settings.get();
const loadPrerequisites = () => sagelight.settings.checkPrerequisites();

/** The site of the first Jira ticket in Intake that sits on a Jira Cloud site: what the Jira site field starts as. */
const loadSuggestedSite = async (): Promise<string | null> => {
  const { entries } = await sagelight.intake.getSnapshot();
  for (const { item } of entries) {
    if (item.kind !== 'jira') continue;
    try {
      const origin = new URL(item.url).origin;
      if (JIRA_SITE.test(origin)) return origin.toLowerCase();
    } catch {
      // A ticket without a usable link suggests nothing.
    }
  }
  return null;
};

const FREE_INTERVALS = [1, 2, 5, 10, 15, 30, 60];
const CLAUDE_INTERVALS = [15, 30, 60, 120, 240];

export function SettingsView() {
  const { state, retry, replace } = useRemote(loadSettings);
  const saved = (settings: AppSettings) => {
    replace(settings);
    currentTheme.set(settings.theme);
    currentPet.set(settings.pet);
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title="Settings" />
      <div className="min-h-0 flex-1 overflow-auto">
        <div className="mx-auto grid max-w-3xl gap-6 px-6 py-5">
          <Appearance unlockedPets={state.status === 'ready' ? state.value.unlockedPets : []} onSaved={saved} />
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
  const [error, setError] = useState<string | null>(null);
  const runSetup = () => setupGate.reopen().catch((failure: unknown) => setError(errorMessage(failure)));
  return (
    <Section
      title="Prerequisites"
      error={error}
      onDismissError={() => setError(null)}
      actions={
        <div className="flex items-center gap-1">
          <Button variant="ghost" onClick={() => void runSetup()}>
            Run setup again
          </Button>
          <Button variant="ghost" icon="refresh" onClick={reload}>
            Check again
          </Button>
        </div>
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

type SectionId =
  | 'claude'
  | 'refresh'
  | 'row-controls'
  | 'priorities'
  | 'statuses'
  | 'jira'
  | 'github'
  | 'slack'
  | 'on-call'
  | 'start'
  | 'workspace'
  | 'planning';

/** What Sagelight does with each status: the line under its name in Status translations. */
const STATUS_ROLE: Record<IdeStatus, string> = {
  'to-do':
    'Not started: no green dot, and sprint work under way ranks above it. Its + offers Move to Selected for Development.',
  selected: 'Not started, like Backlog. Its + offers Move to In Development, and back to Backlog.',
  'in-progress': 'Started; the flow calls it In Development. Its + offers Move Ticket to In Review, and back.',
  'in-review': 'Started. Merge PR leads once its PR is approved; its + offers Move to In QA, and back.',
  'in-qa': 'Started. Its primary action is QA; Move to In QA lands here. Its + offers Close Ticket as Done, and back.',
  done: 'Finished: no dot, and its open windows show in Workspace Maintenance. Its + offers Move back to In QA.',
  'wont-do': 'Finished, like Done.',
  icebox: 'Parked: the Jira scout leaves it out of Intake.',
};

/** Settings → Intake row buttons, in the order the row shows them. */
const ROW_CONTROLS: readonly { id: keyof RowControls; label: string; description: string }[] = [
  { id: 'bump', label: 'Move up / down', description: 'Bump up and Bump down. u and d still work when hidden.' },
  { id: 'park', label: 'Pause', description: 'Park: hide until it changes. p still works when hidden.' },
  { id: 'pin', label: 'Pin', description: 'Keep it under Pinned. Shift+P still works when hidden.' },
  { id: 'snooze', label: 'Schedule', description: 'Snooze until a time you pick. s still works when hidden.' },
];

const TERMINAL_APP_OPTIONS = TERMINAL_APPS.map((value) => ({ value, label: TERMINAL_APP_LABEL[value] }));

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
  const sectionProps = (section: SectionId) => ({
    error: error?.section === section ? error.message : null,
    onDismissError: () => setError(null),
  });
  const suggestion = useRemote(loadSuggestedSite);
  const { models, autoRefresh, onCall } = settings;
  const channels = onCall.channels.join(', ');
  const teams = onCall.teams.join(', ');
  const ignoredReviewers = settings.ignoredReviewers.join(', ');
  const repoFolders = settings.repoFolders.join(', ');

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
          <ModelSelect
            label="Source model"
            value={models.fetch}
            onChange={(fetch) => void update('claude', (current) => ({ models: { ...current.models, fetch } }))}
          />
        </Field>
        <Field label="Ranking model" description="Ranks Intake and reads your feedback.">
          <ModelSelect
            label="Ranking model"
            value={models.rank}
            onChange={(rank) => void update('claude', (current) => ({ models: { ...current.models, rank } }))}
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

      <Section title="Intake row buttons" {...sectionProps('row-controls')}>
        {ROW_CONTROLS.map(({ id, label, description }) => (
          <Field key={id} label={label} description={description}>
            <Switch
              label={`Show ${label}`}
              checked={settings.rowControls[id]}
              onChange={(shown) =>
                void update('row-controls', (current) => ({ rowControls: { ...current.rowControls, [id]: shown } }))
              }
            />
          </Field>
        ))}
      </Section>

      <Section title="Priorities" {...sectionProps('priorities')}>
        <Field
          label="Prioritize"
          description="Claude ranks items that fit a priority above the Basic Prioritization Algorithm first, in this order, and items that fit one below it last. Empty: Claude ranks as usual. Applies from the next Claude refresh."
        >
          <PriorityListEditor
            priorities={settings.priorities}
            onSave={(priorities) => update('priorities', { priorities })}
          />
        </Field>
      </Section>

      <Section title="Status translations" {...sectionProps('statuses')}>
        {IDE_STATUSES.map((status) => {
          const names = settings.statusTranslations[status].join(', ');
          return (
            <Field key={status} label={IDE_STATUS_LABEL[status]} description={STATUS_ROLE[status]}>
              <TextField
                key={names}
                label={`Also means ${IDE_STATUS_LABEL[status]}`}
                value={names}
                placeholder="Other Jira names, comma-separated"
                onCommit={(text) =>
                  void update('statuses', (current) => ({
                    statusTranslations: { ...current.statusTranslations, [status]: splitNames(text) },
                  }))
                }
                className="w-full"
              />
            </Field>
          );
        })}
      </Section>

      <Section title="Jira" {...sectionProps('jira')}>
        {suggestion.state.status !== 'loading' && (
          <JiraSettings
            jira={settings.jira}
            hasJiraToken={settings.hasJiraToken}
            suggestedSite={suggestion.state.status === 'ready' ? suggestion.state.value : null}
            onSave={(patch) => void update('jira', (current) => ({ jira: { ...current.jira, ...patch } }))}
            onSaveToken={(token) => save('jira', () => sagelight.settings.setJiraToken(token))}
            onTest={() => sagelight.settings.testJira()}
          />
        )}
      </Section>

      <Section title="GitHub" {...sectionProps('github')}>
        <Field
          label="Ignore reviews from"
          description="Their approvals don't count: a PR only they approved is not ready to merge. Their comments never wait on you. GitHub logins, comma-separated."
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
        <Field
          label="Review channel"
          description="Your team's Slack channel for PR reviews, a name or id. A copied review request says to paste it here; a Claude refresh reads it for PRs asked to be reviewed in the last 48 hours (Review requested on the row), and others' requests of you show under the Support focus."
        >
          <TextField
            key={settings.reviewChannel}
            label="Review channel"
            value={settings.reviewChannel}
            placeholder="team-reviews"
            onCommit={(text) => void update('github', { reviewChannel: text })}
            className="w-full font-mono"
          />
        </Field>
      </Section>

      <Section title="Slack" {...sectionProps('slack')}>
        <Field
          label="Slack confidence threshold"
          description="Intake shows Slack messages above this confidence (0–100)."
        >
          <TextField
            key={settings.slackCertaintyThreshold}
            label="Slack confidence threshold"
            type="number"
            min={0}
            max={100}
            step={1}
            value={String(settings.slackCertaintyThreshold)}
            onCommit={(text) =>
              void update('slack', { slackCertaintyThreshold: text === '' ? Number.NaN : Number(text) })
            }
            className="w-20 font-mono"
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

      <Section title="Start" {...sectionProps('start')}>
        <Field
          label="Terminal app"
          description="Start and QA open Claude here: a new Space in the built-in Workspace, a new tab in iTerm, or a new Space in Herdr. While that session is open, the row shows Resume, which switches to it."
        >
          <Segmented
            label="Terminal app"
            value={settings.terminalApp}
            options={TERMINAL_APP_OPTIONS}
            onChange={(terminalApp) => void update('start', { terminalApp })}
          />
        </Field>
        <Field
          label="Pick-up skill"
          description="A Claude Code slash command Start runs on a Jira ticket, with the ticket key after it. Leave it empty to use Sagelight's built-in prompt."
        >
          <TextField
            key={settings.pickUpSkill}
            label="Pick-up skill"
            value={settings.pickUpSkill}
            placeholder="Built-in prompt"
            onCommit={(pickUpSkill) => void update('start', { pickUpSkill })}
            className="w-72 font-mono"
          />
        </Field>
        <Field
          label="QA prompt"
          description="QA asks Claude this on a ticket that is In QA. <TICKET> stands for the ticket key."
        >
          <TextField
            key={settings.qaPrompt}
            label="QA prompt"
            value={settings.qaPrompt}
            onCommit={(qaPrompt) => void update('start', { qaPrompt })}
            className="w-full"
          />
        </Field>
        <Field
          label="Repo folders"
          description="Where your clones live. Start asks Claude which repo in them fits the item, then asks you to confirm it. Comma-separated; ~ is fine."
        >
          <TextField
            key={repoFolders}
            label="Repo folders"
            value={repoFolders}
            placeholder="~/git, ~/src"
            onCommit={(text) => void update('start', { repoFolders: splitNames(text) })}
            className="w-full font-mono"
          />
        </Field>
        <Field
          label="Multi-repo folder"
          description="When an item needs several repos, Start opens Claude in a folder here that links them all, or offers to create one."
        >
          <TextField
            key={settings.multiRepoFolder}
            label="Multi-repo folder"
            value={settings.multiRepoFolder}
            placeholder="~/git/multirepo_projects"
            onCommit={(multiRepoFolder) => void update('start', { multiRepoFolder })}
            className="w-72 font-mono"
          />
        </Field>
        <Field
          label="Saved folders"
          description="A GitHub repo or Jira project key, and a folder you picked for it. Select Path adds one; Claude reads them as hints."
        >
          <WorkspaceMapEditor
            map={settings.workspaceMap}
            onSave={(workspaceMap) => update('start', { workspaceMap })}
            pickFolder={pickFolder('start')}
          />
        </Field>
      </Section>

      <Section title="Workspace" {...sectionProps('workspace')}>
        <Field
          label="Chime"
          description="Plays a sound when a Space's Claude finishes (Glass) or needs you (Ping), whichever tab you are on."
        >
          <Switch
            label="Chime when Claude finishes or needs you"
            checked={settings.workspaceChime}
            onChange={(workspaceChime) => void update('workspace', { workspaceChime })}
          />
        </Field>
      </Section>

      <Section title="Planning" {...sectionProps('planning')}>
        <Field
          label="Projects folder"
          description="Each Planning project is a JSON file here, named after its epic and title. ~ is your home folder."
        >
          <div className="flex items-center gap-2">
            <TextField
              key={settings.planningFolder}
              label="Planning folder"
              value={settings.planningFolder}
              onCommit={(planningFolder) => void update('planning', { planningFolder })}
              className="flex-1 font-mono"
            />
            <Button
              icon="folder"
              aria-label="Choose planning folder"
              title="Choose folder"
              onClick={() =>
                void pickFolder('planning')().then(
                  (planningFolder) => planningFolder && void update('planning', { planningFolder }),
                )
              }
            />
          </div>
        </Field>
      </Section>
    </>
  );
}
