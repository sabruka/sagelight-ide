import { describe, expect, it, vi } from 'vitest';
import type { IntakeItem } from '@shared/domain';
import { ReferenceAdder, type ReferenceAdderDeps } from './reference-adder';

const item = (id: string, title: string) => ({ id, title }) as IntakeItem;

function adder(patch: Partial<ReferenceAdderDeps> = {}) {
  const deps = {
    pullRequest: vi.fn(async () => item('github-pr:acme/web#91', 'Fix the receipt')),
    ticket: vi.fn(async (key: string) => item(`jira:${key}`, 'Show the total')),
    intake: { addItems: vi.fn(() => 1) },
    pin: vi.fn(),
    ...patch,
  };
  return { deps, adder: new ReferenceAdder(deps) };
}

describe('ReferenceAdder', () => {
  it('reads a PR link through GitHub, adds the PR and pins it', async () => {
    const { deps, adder: a } = adder();
    const added = await a.add('https://github.com/acme/web/pull/91');

    expect(deps.pullRequest).toHaveBeenCalledWith(
      { kind: 'github', owner: 'acme', name: 'web', number: 91 },
      expect.any(AbortSignal),
    );
    expect(deps.intake.addItems).toHaveBeenCalledWith([expect.objectContaining({ id: 'github-pr:acme/web#91' })]);
    expect(deps.pin).toHaveBeenCalledWith(expect.objectContaining({ id: 'github-pr:acme/web#91' }));
    expect(added).toEqual({ itemId: 'github-pr:acme/web#91', title: 'Fix the receipt', already: false });
    expect(deps.ticket).not.toHaveBeenCalled();
  });

  it('reads a Jira key through Jira, and says when the row was already added', async () => {
    const { deps, adder: a } = adder({ intake: { addItems: vi.fn(() => 0) } });
    const added = await a.add('plat-7');

    expect(deps.ticket).toHaveBeenCalledWith('PLAT-7', expect.any(AbortSignal));
    expect(added).toMatchObject({ itemId: 'jira:PLAT-7', already: true });
  });

  it('refuses text that is neither, reading nothing', async () => {
    const { deps, adder: a } = adder();
    await expect(a.add('the receipt bug')).rejects.toThrow('Paste a GitHub PR link or a Jira ticket key');
    expect(deps.pullRequest).not.toHaveBeenCalled();
    expect(deps.ticket).not.toHaveBeenCalled();
  });

  it('adds and pins nothing when the read fails', async () => {
    const { deps, adder: a } = adder({
      ticket: vi.fn(async () => {
        throw new Error('Adding a Jira ticket requires Jira API setup (Settings → Jira).');
      }),
    });
    await expect(a.add('PLAT-7')).rejects.toThrow('requires Jira API setup');
    expect(deps.intake.addItems).not.toHaveBeenCalled();
    expect(deps.pin).not.toHaveBeenCalled();
  });
});
