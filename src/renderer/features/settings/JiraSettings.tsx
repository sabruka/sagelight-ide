import { useState } from 'react';
import type { JiraConnection, JiraSettings as JiraSettingsValue } from '@shared/domain';
import { Button } from '../../ui/Button';
import { errorMessage } from '../../ui/remote';
import { JiraTokenField } from './editors';
import { Field, TextField } from './fields';

const TOKEN_PAGE = 'https://id.atlassian.com/manage-profile/security/api-tokens';

interface JiraSettingsProps {
  jira: JiraSettingsValue;
  hasJiraToken: boolean;
  /** The site of a Jira ticket already in Intake, offered as the site until the owner commits one. */
  suggestedSite: string | null;
  onSave: (patch: Partial<JiraSettingsValue>) => void;
  onSaveToken: (token: string | null) => Promise<boolean>;
  onTest: () => Promise<JiraConnection>;
}

/** The rows of the Jira section: the site and account Sagelight calls the REST API as, and a way to check them. */
export function JiraSettings({ jira, hasJiraToken, suggestedSite, onSave, onSaveToken, onTest }: JiraSettingsProps) {
  const [result, setResult] = useState<{ tone: 'good' | 'bad'; text: string } | 'testing' | null>(null);
  const test = async () => {
    setResult('testing');
    try {
      const connection = await onTest();
      setResult(
        connection.ok
          ? { tone: 'good', text: `Connected as ${connection.displayName}` }
          : { tone: 'bad', text: connection.message },
      );
    } catch (failure) {
      setResult({ tone: 'bad', text: errorMessage(failure) });
    }
  };
  return (
    <>
      <Field
        label="Jira site"
        description="Your Jira Cloud address. Tickets on it are read and changed through Jira's API; any others go through Claude."
      >
        <TextField
          key={jira.site ?? ''}
          label="Jira site"
          value={jira.site ?? ''}
          initialDraft={jira.site ?? suggestedSite ?? ''}
          placeholder="https://acme.atlassian.net"
          onCommit={(site) => onSave({ site: site === '' ? null : site })}
          className="w-full font-mono"
        />
      </Field>
      <Field label="Atlassian email" description="The email you sign in to Jira with.">
        <TextField
          key={jira.email ?? ''}
          label="Atlassian email"
          type="email"
          value={jira.email ?? ''}
          placeholder="you@example.com"
          onCommit={(email) => onSave({ email: email === '' ? null : email })}
          className="w-full"
        />
      </Field>
      <Field
        label="API token"
        description={
          <>
            Stored with the OS keychain; never shown again.{' '}
            <a href={TOKEN_PAGE} target="_blank" rel="noreferrer" className="text-accent-400 hover:underline">
              Create a token
            </a>
          </>
        }
      >
        <JiraTokenField hasToken={hasJiraToken} onSave={onSaveToken} />
      </Field>
      <Field label="Connection" description="Asks Jira who these credentials belong to.">
        <Button
          icon="refresh"
          spinning={result === 'testing'}
          disabled={result === 'testing'}
          onClick={() => void test()}
        >
          Test connection
        </Button>
        {result !== null && result !== 'testing' && (
          <span role="status" className={`text-meta ${result.tone === 'good' ? 'text-good' : 'text-bad'}`}>
            {result.text}
          </span>
        )}
      </Field>
    </>
  );
}
