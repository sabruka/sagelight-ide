import { describe, expect, it } from 'vitest';
import { parseItemReference } from './item-reference';

describe('parseItemReference', () => {
  it('reads a GitHub PR link, with or without a trailing tab, query or anchor', () => {
    const pr = { kind: 'github', owner: 'acme', name: 'web.app', number: 91 };
    expect(parseItemReference('https://github.com/acme/web.app/pull/91')).toEqual(pr);
    expect(parseItemReference('  https://github.com/acme/web.app/pull/91/files?w=1 ')).toEqual(pr);
    expect(parseItemReference('https://github.com/acme/web.app/pull/91#discussion_r1')).toEqual(pr);
  });

  it('reads a Jira key in any case, and a Jira ticket link', () => {
    expect(parseItemReference('PLAT-123')).toEqual({ kind: 'jira', key: 'PLAT-123' });
    expect(parseItemReference(' plat-123 ')).toEqual({ kind: 'jira', key: 'PLAT-123' });
    expect(parseItemReference('https://acme.atlassian.net/browse/PLAT-123')).toEqual({ kind: 'jira', key: 'PLAT-123' });
    expect(
      parseItemReference('https://acme.atlassian.net/jira/software/projects/PLAT/boards/1?selectedIssue=PLAT-123'),
    ).toEqual({ kind: 'jira', key: 'PLAT-123' });
  });

  it('refuses anything else: issues, other sites, bare numbers, prose', () => {
    expect(parseItemReference('https://github.com/acme/web/issues/91')).toBeNull();
    expect(parseItemReference('https://gitlab.com/acme/web/pull/91')).toBeNull();
    expect(parseItemReference('91')).toBeNull();
    expect(parseItemReference('fix PLAT-123 please')).toBeNull();
    expect(parseItemReference('')).toBeNull();
  });
});
