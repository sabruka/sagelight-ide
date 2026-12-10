import { describe, expect, it } from 'vitest';
import type { IsoDate } from './domain';
import { newProject } from './planning-engine';
import {
  classifyFound,
  classifyStart,
  confluencePageId,
  epicKeyOf,
  freeFileName,
  googleDocId,
  projectFileName,
  snakeCase,
  suggestionsFor,
} from './planning-links';

const AT = '2026-12-10T09:00:00.000Z' as IsoDate;
const DOC = 'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOp/edit';
const PAGE = 'https://acme.atlassian.net/wiki/spaces/ENG/pages/123456/Checkout+RFC';

describe('epicKeyOf', () => {
  it('reads a bare key, a browse link and a board link', () => {
    expect(epicKeyOf('gg-1305')).toBe('GG-1305');
    expect(epicKeyOf(' https://acme.atlassian.net/browse/GG-1305 ')).toBe('GG-1305');
    expect(epicKeyOf('https://acme.atlassian.net/jira/software/projects/GG/boards/1?selectedIssue=GG-7')).toBe('GG-7');
  });

  it('refuses words, other sites and Confluence links', () => {
    expect(epicKeyOf('not a key')).toBeNull();
    expect(epicKeyOf('https://example.com/browse/GG-1')).toBeNull();
    expect(epicKeyOf(PAGE)).toBeNull();
  });
});

describe('link ids', () => {
  it("finds a Google Doc's file id and a Confluence page id", () => {
    expect(googleDocId(DOC)).toBe('1AbCdEfGhIjKlMnOp');
    expect(googleDocId('https://example.com/d/1AbCdEfGhIjKlMnOp')).toBeNull();
    expect(confluencePageId(PAGE)).toBe('123456');
    expect(confluencePageId('https://acme.atlassian.net/wiki/pages/viewpage.action?pageId=987')).toBe('987');
    expect(confluencePageId('https://acme.atlassian.net/wiki/x/AbCd')).toBeNull();
  });
});

describe('classifyStart', () => {
  it('tells an epic, a PRD, an RFC and a design link apart', () => {
    expect(classifyStart('GG-1')).toEqual({ kind: 'epic', key: 'GG-1' });
    expect(classifyStart(DOC)).toEqual({ kind: 'prd', url: DOC });
    expect(classifyStart(PAGE)).toEqual({ kind: 'rfc', url: PAGE });
    expect(classifyStart('https://checkout-proto.vercel.app/')).toEqual({
      kind: 'design',
      url: 'https://checkout-proto.vercel.app/',
    });
    expect(classifyStart('nonsense')).toBeNull();
    expect(classifyStart('javascript:alert(1)')).toBeNull();
  });
});

describe('classifyFound', () => {
  it('keeps design links only from the design hosts', () => {
    const hosts = ['figma.com', 'vercel.app'];
    expect(classifyFound('https://www.figma.com/file/abc', hosts)).toBe('design');
    expect(classifyFound('https://proto.vercel.app', hosts)).toBe('design');
    expect(classifyFound('https://notfigma.com/file', hosts)).toBeNull();
    expect(classifyFound(PAGE, hosts)).toBe('rfc');
    expect(classifyFound(DOC, hosts)).toBe('prd');
    expect(classifyFound('https://example.com', hosts)).toBeNull();
  });
});

describe('suggestionsFor', () => {
  it('offers what the documents link that the project lacks, each once, minus what the owner turned down', () => {
    const project = newProject({
      id: 'p1',
      title: 'Checkout',
      epicKey: 'GG-1',
      links: { prd: DOC, rfc: null, design: [] },
      now: AT,
    });
    project.reads.prd = {
      status: 'ok',
      at: AT,
      value: {
        title: 'Checkout',
        status: 'Draft',
        epicKey: null,
        jiraProject: null,
        rfcLinks: [PAGE],
        designLinks: ['https://www.figma.com/file/abc', 'https://www.figma.com/file/old'],
      },
    };
    project.reads.epic = {
      status: 'ok',
      at: AT,
      value: {
        key: 'GG-1',
        summary: 'Checkout',
        status: 'To Do',
        category: 'new',
        flagged: false,
        links: [`${PAGE}#top`, DOC, 'https://example.com/x'],
        children: [],
      },
    };
    project.dismissed = ['https://www.figma.com/file/old'];

    expect(suggestionsFor(project)).toEqual([
      { kind: 'rfc', url: PAGE, from: 'prd' },
      { kind: 'design', url: 'https://www.figma.com/file/abc', from: 'prd' },
    ]);
  });
});

describe('file names', () => {
  it('snake-cases the title, with the epic key in front once attached', () => {
    expect(snakeCase('Checkout v2: the New Flow!')).toBe('checkout_v2_the_new_flow');
    expect(snakeCase('Café crème')).toBe('cafe_creme');
    expect(snakeCase('!!!')).toBe('untitled');
    expect(projectFileName('Checkout v2', null)).toBe('checkout_v2.json');
    expect(projectFileName('Checkout v2', 'GG-1305')).toBe('GG-1305_checkout_v2.json');
  });

  it('numbers a name already taken', () => {
    expect(freeFileName('a.json', new Set())).toBe('a.json');
    expect(freeFileName('a.json', new Set(['a.json', 'a_2.json']))).toBe('a_3.json');
  });
});
