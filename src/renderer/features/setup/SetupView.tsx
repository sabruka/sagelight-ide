import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { TERMINAL_APPS, type AppSettings, type Prerequisite, type SettingsPatch } from '@shared/domain';
import { sagelight } from '../../api';
import type { ViewId } from '../../shell/navigation';
import { Button } from '../../ui/Button';
import { Icon } from '../../ui/Icon';
import { InlineError } from '../../ui/InlineError';
import { errorMessage, useRemote } from '../../ui/remote';
import { Segmented } from '../../ui/Segmented';
import { TERMINAL_APP_LABEL } from '../intake/item-launch';
import { JiraSettings } from '../settings/JiraSettings';
import { Field, TextField } from '../settings/fields';
import { PREREQUISITE_LABEL } from '../settings/prerequisite-labels';
import { setupGate } from './setup-gate';

type StepId = 'claude' | 'github' | 'jira' | 'code' | 'start' | 'done';

const STEPS: readonly { id: StepId; title: string; intro: string }[] = [
  {
    id: 'claude',
    title: 'Claude Code',
    intro:
      'Sagelight ranks your work with Claude, and Start opens Claude Code on a ticket. Install it and log in once.',
  },
  {
    id: 'github',
    title: 'GitHub',
    intro: 'Sagelight reads your pull requests and the reviews asked of you through the GitHub CLI.',
  },
  {
    id: 'jira',
    title: 'Jira',
    intro:
      "Sagelight reads and moves your tickets through Jira's API. Skip this to have Claude read Jira through your Atlassian connector instead, which is slower.",
  },
  {
    id: 'code',
    title: 'Your code',
    intro: 'Start opens Claude in the repo that fits a ticket. Tell Sagelight where your clones live.',
  },
  {
    id: 'start',
    title: 'How Start opens Claude',
    intro: 'Pick where Start opens Claude Code, and what it runs on a ticket. You can change both in Settings → Start.',
  },
  { id: 'done', title: 'Done', intro: 'Anything skipped can be set up later in Settings.' },
];

const TERMINAL_APP_OPTIONS = TERMINAL_APPS.map((value) => ({ value, label: TERMINAL_APP_LABEL[value] }));

const loadSettings = () => sagelight.settings.get();
const loadPrerequisites = () => sagelight.settings.checkPrerequisites();
const loadSummary = async () => {
  const [checks, jira] = await Promise.all([sagelight.settings.checkPrerequisites(), sagelight.settings.testJira()]);
  return { checks, jira };
};

/** "~/git, ~/src" -> ["~/git", "~/src"]. */
const splitFolders = (text: string): string[] =>
  text
    .split(',')
    .map((folder) => folder.trim())
    .filter(Boolean);

/** First-run setup: one step per thing Sagelight needs, each checked live and each skippable. */
export function SetupView({ onNavigate }: { onNavigate: (view: ViewId) => void }) {
  const { state, retry, replace } = useRemote(loadSettings);
  const [index, setIndex] = useState(0);
  // Whether each step's own check passes, as it last reported; Start's choices always do.
  const [passed, setPassed] = useState<Partial<Record<StepId, boolean>>>({ start: true });
  const [error, setError] = useState<string | null>(null);
  const report = useCallback(
    (id: StepId, ok: boolean) => setPassed((current) => (current[id] === ok ? current : { ...current, [id]: ok })),
    [],
  );
  const saved = (change: Promise<AppSettings>): Promise<boolean> =>
    change.then(
      (settings) => {
        replace(settings);
        setError(null);
        return true;
      },
      (failure: unknown) => {
        setError(errorMessage(failure));
        return false;
      },
    );
  const update = (patch: SettingsPatch) => saved(sagelight.settings.update(patch));
  const saveJiraToken = (token: string | null) => saved(sagelight.settings.setJiraToken(token));
  const finish = async (view: ViewId) => {
    try {
      onNavigate(view);
      await setupGate.finish();
    } catch (failure) {
      setError(errorMessage(failure));
    }
  };

  const step = STEPS[index] ?? STEPS[0]!;
  const last = index === STEPS.length - 1;

  return (
    <section aria-label="Set up Sagelight" className="flex h-full flex-col bg-canvas text-ui text-fg">
      <header className="flex h-10 shrink-0 items-center gap-3 border-b border-line-soft bg-panel px-4">
        <h1 className="font-display text-ui font-semibold text-fg-strong">Set up Sagelight</h1>
        <span className="text-meta text-fg-faint tabular-nums">
          Step {index + 1} of {STEPS.length}
        </span>
        <Button variant="ghost" className="ml-auto" onClick={() => void finish('intake')}>
          Skip setup
        </Button>
      </header>

      <div className="flex min-h-0 flex-1">
        <nav aria-label="Setup steps" className="w-48 shrink-0 border-r border-line-soft bg-panel px-3 py-4">
          <ol className="grid gap-1">
            {STEPS.map((entry, position) => (
              <li
                key={entry.id}
                aria-current={position === index ? 'step' : undefined}
                className={`flex items-center gap-2 rounded px-2 py-1 text-meta ${
                  position === index ? 'bg-hover text-fg-strong' : 'text-fg-muted'
                }`}
              >
                <span className="w-4 text-center text-fg-faint tabular-nums">{position + 1}</span>
                {entry.title}
                {passed[entry.id] && entry.id !== 'start' && (
                  <Icon name="check" size={12} className="ml-auto text-good" />
                )}
              </li>
            ))}
          </ol>
        </nav>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto grid max-w-2xl gap-4 px-6 py-8">
            <div className="grid gap-1">
              <h2 className="font-display text-ui font-semibold text-fg-strong">{step.title}</h2>
              <p className="text-meta text-fg-muted">{step.intro}</p>
            </div>
            {state.status === 'loading' && <p className="text-meta text-fg-faint">Loading…</p>}
            {state.status === 'error' && (
              <InlineError title="Couldn't load settings" message={state.message} onRetry={retry} />
            )}
            {state.status === 'ready' && (
              <StepBody
                // A fresh body per step, so each step's checks run and report for that step.
                key={step.id}
                id={step.id}
                settings={state.value}
                update={update}
                saveJiraToken={saveJiraToken}
                report={report}
                onOpenSettings={() => void finish('settings')}
              />
            )}
            {error && <InlineError title="Couldn't save" message={error} onDismiss={() => setError(null)} />}
          </div>
        </div>
      </div>

      <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-line-soft bg-panel px-4 py-2">
        <Button disabled={index === 0} onClick={() => setIndex(index - 1)}>
          Back
        </Button>
        {last ? (
          <Button variant="primary" onClick={() => void finish('intake')}>
            Open Sagelight
          </Button>
        ) : (
          <Button variant={passed[step.id] ? 'primary' : 'default'} onClick={() => setIndex(index + 1)}>
            {passed[step.id] ? 'Next' : 'Skip for now'}
          </Button>
        )}
      </footer>
    </section>
  );
}

interface StepBodyProps {
  id: StepId;
  settings: AppSettings;
  update: (patch: SettingsPatch) => Promise<boolean>;
  saveJiraToken: (token: string | null) => Promise<boolean>;
  report: (id: StepId, ok: boolean) => void;
  onOpenSettings: () => void;
}

function StepBody({ id, settings, update, saveJiraToken, report, onOpenSettings }: StepBodyProps) {
  switch (id) {
    case 'claude':
      return <PrerequisiteCheck id="claude" onResult={(ok) => report('claude', ok)} />;
    case 'github':
      return <PrerequisiteCheck id="gh" onResult={(ok) => report('github', ok)} />;
    case 'jira':
      return (
        <div className="grid gap-1">
          <JiraSettings
            jira={settings.jira}
            hasJiraToken={settings.hasJiraToken}
            suggestedSite={null}
            onSave={(patch) => void update({ jira: { ...settings.jira, ...patch } })}
            onSaveToken={saveJiraToken}
            onTest={async () => {
              const connection = await sagelight.settings.testJira();
              report('jira', connection.ok);
              return connection;
            }}
          />
        </div>
      );
    case 'code':
      return <CodeStep settings={settings} update={update} onResult={(ok) => report('code', ok)} />;
    case 'start':
      return <StartStep settings={settings} update={update} />;
    case 'done':
      return <DoneStep settings={settings} onOpenSettings={onOpenSettings} />;
  }
}

/** One prerequisite's live result, with how to fix it and Check again. */
function PrerequisiteCheck({ id, onResult }: { id: Prerequisite['id']; onResult: (ok: boolean) => void }) {
  const { state, retry } = useRemote(loadPrerequisites);
  const check = state.status === 'ready' ? state.value.find((entry) => entry.id === id) : undefined;
  const ok = check?.ok;
  useEffect(() => {
    if (ok !== undefined) onResult(ok);
    // Report each new result once; onResult is a fresh closure every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, ok]);

  return (
    <div className="grid justify-items-start gap-2">
      <div
        role="status"
        aria-label={`${PREREQUISITE_LABEL[id]} check`}
        className="flex w-full items-start gap-2.5 rounded bg-panel p-3 ring-1 ring-line-soft"
      >
        {state.status === 'loading' && <span className="text-meta text-fg-faint">Checking…</span>}
        {state.status === 'error' && <span className="text-meta text-bad">Couldn't check: {state.message}</span>}
        {check && (
          <>
            <Icon
              name={check.ok ? 'check' : 'x'}
              size={14}
              className={`mt-[3px] ${check.ok ? 'text-good' : 'text-bad'}`}
            />
            <div className="grid gap-0.5">
              <span className="text-fg">{check.detail}</span>
              {check.fixHint && <FixHint text={check.fixHint} />}
            </div>
          </>
        )}
      </div>
      <Button icon="refresh" spinning={state.status === 'loading'} onClick={retry}>
        Check again
      </Button>
    </div>
  );
}

/** A fix hint, with its `commands` as code and its links clickable. */
function FixHint({ text }: { text: string }) {
  const parts = text.split(/(`[^`]+`|https:\/\/\S+?(?=[,.]?(?:\s|$)))/);
  return (
    <span className="text-meta text-fg-muted">
      {parts.map((part, position): ReactNode => {
        if (part.startsWith('`'))
          return (
            <code key={position} className="rounded bg-canvas px-1 py-px font-mono text-warn">
              {part.slice(1, -1)}
            </code>
          );
        if (part.startsWith('https://'))
          return (
            <a key={position} href={part} target="_blank" rel="noreferrer" className="text-accent-400 hover:underline">
              {part}
            </a>
          );
        return part;
      })}
    </span>
  );
}

function CodeStep({
  settings,
  update,
  onResult,
}: {
  settings: AppSettings;
  update: (patch: SettingsPatch) => Promise<boolean>;
  onResult: (ok: boolean) => void;
}) {
  const repoFolders = settings.repoFolders.join(', ');
  const addFolder = async () => {
    const folder = await sagelight.settings.pickFolder();
    if (folder && !settings.repoFolders.includes(folder))
      void update({ repoFolders: [...settings.repoFolders, folder] });
  };
  return (
    <div className="grid gap-1">
      <Field
        label="Repo folders"
        description="Folders that hold your clones, one level down. Comma-separated; ~ is fine."
      >
        <TextField
          key={repoFolders}
          label="Repo folders"
          value={repoFolders}
          placeholder="~/git, ~/src"
          onCommit={(text) => void update({ repoFolders: splitFolders(text) })}
          className="w-full font-mono"
        />
        <Button icon="folder" onClick={() => void addFolder()}>
          Add folder…
        </Button>
      </Field>
      <Field
        label="Multi-repo folder"
        description="When a ticket spans several repos, Start opens Claude in a folder here that links them all."
      >
        <TextField
          key={settings.multiRepoFolder}
          label="Multi-repo folder"
          value={settings.multiRepoFolder}
          placeholder="~/git/multirepo_projects"
          onCommit={(multiRepoFolder) => void update({ multiRepoFolder })}
          className="w-72 font-mono"
        />
      </Field>
      <div className="pt-2">
        {/* A new folder list checks again from scratch. */}
        <PrerequisiteCheck key={repoFolders} id="repos" onResult={onResult} />
      </div>
    </div>
  );
}

function StartStep({
  settings,
  update,
}: {
  settings: AppSettings;
  update: (patch: SettingsPatch) => Promise<boolean>;
}) {
  return (
    <div className="grid gap-1">
      <Field
        label="Open Claude in"
        description="Workspace is built in. iTerm opens a new tab; Herdr, a new Space (the Herdr app must be installed)."
      >
        <Segmented
          label="Open Claude in"
          value={settings.terminalApp}
          options={TERMINAL_APP_OPTIONS}
          onChange={(terminalApp) => void update({ terminalApp })}
        />
      </Field>
      <Field
        label="Pick-up skill"
        description="A Claude Code slash command Start runs on a Jira ticket, with the key after it. Leave it empty to use Sagelight's built-in prompt."
      >
        <TextField
          key={settings.pickUpSkill}
          label="Pick-up skill"
          value={settings.pickUpSkill}
          placeholder="Built-in prompt"
          onCommit={(pickUpSkill) => void update({ pickUpSkill })}
          className="w-72 font-mono"
        />
      </Field>
    </div>
  );
}

/** What is set up, from each check run now, not from which button was pressed. */
function DoneStep({ settings, onOpenSettings }: { settings: AppSettings; onOpenSettings: () => void }) {
  const { state, retry } = useRemote(loadSummary);
  if (state.status === 'loading') return <p className="text-meta text-fg-faint">Checking…</p>;
  if (state.status === 'error')
    return <InlineError title="Couldn't check your setup" message={state.message} onRetry={retry} />;
  const { checks, jira } = state.value;
  const found = (id: Prerequisite['id']) => checks.find((check) => check.id === id);
  const rows: { label: string; ok: boolean; detail: string }[] = [
    ...(['claude', 'gh'] as const).map((id) => ({
      label: PREREQUISITE_LABEL[id],
      ok: found(id)?.ok ?? false,
      detail: found(id)?.detail ?? '',
    })),
    {
      label: 'Jira',
      ok: jira.ok,
      detail: jira.ok ? `Connected as ${jira.displayName}` : 'Not set up: Claude reads Jira through your connector.',
    },
    { label: PREREQUISITE_LABEL.repos, ok: found('repos')?.ok ?? false, detail: found('repos')?.detail ?? '' },
  ];
  return (
    <div className="grid gap-3">
      <ul aria-label="Setup summary" className="grid rounded bg-panel ring-1 ring-line-soft">
        {rows.map((row) => (
          <li
            key={row.label}
            aria-label={row.label}
            data-state={row.ok ? 'set-up' : 'skipped'}
            className="flex items-start gap-2.5 border-b border-line-soft px-3 py-2.5 last:border-b-0"
          >
            {row.ok ? (
              <Icon name="check" size={14} className="mt-[3px] text-good" />
            ) : (
              <span aria-hidden className="mt-[3px] size-3.5 shrink-0 rounded-full ring-1 ring-fg-faint ring-inset" />
            )}
            <div className="grid flex-1 gap-0.5">
              <span className="text-fg">
                {row.label} <span className="text-meta text-fg-muted">{row.ok ? 'set up' : 'skipped'}</span>
              </span>
              <span className="text-meta text-fg-faint">{row.detail}</span>
            </div>
            {!row.ok && (
              <Button variant="ghost" onClick={onOpenSettings}>
                Fix in Settings
              </Button>
            )}
          </li>
        ))}
        <li aria-label="Start" className="flex items-start gap-2.5 px-3 py-2.5" data-state="set-up">
          <Icon name="check" size={14} className="mt-[3px] text-good" />
          <span className="text-fg">
            Start opens Claude in{' '}
            <span className="text-meta text-fg-muted">{TERMINAL_APP_LABEL[settings.terminalApp]}</span>
          </span>
        </li>
      </ul>
    </div>
  );
}
