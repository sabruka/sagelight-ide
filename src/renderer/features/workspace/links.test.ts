import { afterEach, describe, expect, it, vi } from 'vitest';
import { followsLink, openLink } from './links';

const plain = { metaKey: false, ctrlKey: false };
const cmd = { metaKey: true, ctrlKey: false };
const ctrl = { metaKey: false, ctrlKey: true };

describe('followsLink', () => {
  it('follows Cmd+click on macOS and Ctrl+click elsewhere', () => {
    expect(followsLink(cmd, true)).toBe(true);
    expect(followsLink(ctrl, true)).toBe(false);
    expect(followsLink(ctrl, false)).toBe(true);
    expect(followsLink(cmd, false)).toBe(false);
  });

  it('leaves a plain click to select text', () => {
    expect(followsLink(plain, true)).toBe(false);
    expect(followsLink(plain, false)).toBe(false);
  });
});

describe('openLink', () => {
  const open = vi.fn();
  vi.stubGlobal('window', { open });
  afterEach(() => open.mockReset());

  it('opens a web link on Cmd+click', () => {
    openLink(cmd, 'https://github.com/acme/web/pull/9', true);
    expect(open).toHaveBeenCalledWith('https://github.com/acme/web/pull/9', '_blank', 'noopener');
  });

  it('opens nothing on a plain click, or for a link that is not http(s)', () => {
    openLink(plain, 'https://github.com/acme/web/pull/9', true);
    openLink(cmd, 'file:///etc/passwd', true);
    openLink(cmd, 'javascript:alert(1)', true);
    expect(open).not.toHaveBeenCalled();
  });
});
