import { describe, expect, it } from 'vitest';
import { isAgentFileName, parseAgentFile } from './agent-file';

describe('parseAgentFile', () => {
  it('parses a valid file', () => {
    const content = [
      '---',
      'name: reviewer',
      'description: Reviews pull requests.',
      'tools: Read, Grep',
      'model: claude-sonnet-5-5',
      '---',
      '',
      'You review code.',
      '',
    ].join('\n');

    expect(parseAgentFile('reviewer.md', content, '/agents/reviewer.md')).toEqual({
      valid: true,
      fileName: 'reviewer.md',
      path: '/agents/reviewer.md',
      content,
      definition: {
        name: 'reviewer',
        description: 'Reviews pull requests.',
        tools: ['Read', 'Grep'],
        model: 'claude-sonnet-5-5',
        prompt: 'You review code.',
      },
    });
  });

  it('accepts tools as a list, and leaves tools and model empty when absent', () => {
    const listed = parseAgentFile('a.md', '---\nname: a\ndescription: d\ntools:\n  - Read\n  - Bash\n---\nbody');
    const bare = parseAgentFile('b.md', '---\nname: b\ndescription: d\n---\nbody');

    expect(listed.valid && listed.definition.tools).toEqual(['Read', 'Bash']);
    expect(bare.valid && bare.definition).toMatchObject({ tools: [], model: null });
  });

  it.each([
    ['missing front matter', 'You review code.', 'missing front matter: the file must start with a --- line'],
    ['unclosed front matter', '---\nname: a\ndescription: d\n', 'front matter is not closed: add a --- line after it'],
    ['missing name', '---\ndescription: d\n---\nbody', 'name is required'],
    ['missing description', '---\nname: a\n---\nbody', 'description is required'],
    ['tools of the wrong type', '---\nname: a\ndescription: d\ntools: 3\n---\n', 'tools must be a comma-separated'],
    ['broken YAML', '---\nname: [a\n---\n', 'front matter is not valid YAML'],
  ])('reports %s', (_case, content, error) => {
    const file = parseAgentFile('a.md', content);

    expect(file.valid).toBe(false);
    expect(!file.valid && file.error).toContain(error);
  });
});

describe('isAgentFileName', () => {
  it.each(['jira-scout.md', 'a.md', '9lives.md'])('accepts %s', (name) => {
    expect(isAgentFileName(name)).toBe(true);
  });

  it.each(['../x.md', 'x.txt', 'dir/x.md', '.x.md', '-x.md', 'X.md', 'x.md/', 'x'])('rejects %s', (name) => {
    expect(isAgentFileName(name)).toBe(false);
  });
});
