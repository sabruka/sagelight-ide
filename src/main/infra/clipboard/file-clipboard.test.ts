import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FileClipboard } from './file-clipboard';

describe('FileClipboard', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sagelight-clipboard-'));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('keeps the last thing copied in its file, as JSON, instead of on the system clipboard', async () => {
    const path = join(dir, 'clipboard.json');
    const clipboard = new FileClipboard(path);
    await clipboard.write({ text: 'one', html: '<b>one</b>' });
    await clipboard.write({ text: 'two', html: '<b>two</b>' });
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ text: 'two', html: '<b>two</b>' });
  });
});
