import { describe, expect, it } from 'vitest';
import { documentStatus, storageLinks, storageToText } from './doc-status';

describe('documentStatus', () => {
  it('reads the Document status row first, then the Status row, then a status: line', () => {
    expect(documentStatus('| Owner | Ana |\n| **Document status** | **Approved** |\n| Status | Draft |')).toBe(
      'Approved',
    );
    expect(documentStatus('| Owner | Ana |\n| Status | In review |')).toBe('In review');
    expect(documentStatus('Intro\nStatus: Signed off\nMore')).toBe('Signed off');
    expect(documentStatus('**Status** — Draft')).toBe('Draft');
  });

  it('skips an empty row and finds nothing in a page without one', () => {
    expect(documentStatus('| Document status | |\nStatus: WIP')).toBe('WIP');
    expect(documentStatus('Nothing here about state.')).toBeNull();
    expect(documentStatus('The status quo is fine.')).toBeNull();
  });
});

describe('storageToText', () => {
  it('turns table rows into | cells | and status lozenges into their title', () => {
    const storage =
      '<table><tbody><tr><th><p>Status</p></th><td><p><ac:structured-macro ac:name="status" ac:schema-version="1"><ac:parameter ac:name="colour">Green</ac:parameter><ac:parameter ac:name="title">APPROVED</ac:parameter></ac:structured-macro></p></td></tr></tbody></table><p>Body &amp; more</p>';
    const text = storageToText(storage);
    expect(text).toContain('| Status | APPROVED |');
    expect(text).toContain('Body & more');
    expect(documentStatus(text)).toBe('APPROVED');
  });
});

describe('storageLinks', () => {
  it('collects anchors, link macros and bare URLs, each once', () => {
    const storage =
      '<p><a href="https://www.figma.com/file/abc?a=1&amp;b=2">Design</a> and https://docs.google.com/document/d/1AbCdEfGhIjKlMnOp/edit. <ri:url ri:value="https://proto.vercel.app" /> <a href="https://www.figma.com/file/abc?a=1&amp;b=2">again</a> <a href="/wiki/relative">x</a></p>';
    expect(storageLinks(storage)).toEqual([
      'https://www.figma.com/file/abc?a=1&b=2',
      'https://proto.vercel.app',
      'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOp/edit',
    ]);
  });
});

describe('storageLinks limits', () => {
  it('drops a link too long to keep', () => {
    expect(storageLinks(`<a href="https://example.com/${'a'.repeat(2000)}">x</a> https://proto.vercel.app`)).toEqual([
      'https://proto.vercel.app',
    ]);
  });
});
