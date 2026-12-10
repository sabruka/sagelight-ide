// Links and names for Planning: what a pasted link is, which links a document points at the project lacks, and the
// project's file name.

import {
  DEFAULT_WORDS,
  EPIC_KEY,
  PLAN_LIMITS,
  type LinkKind,
  type PlanLinks,
  type PlanProject,
  type PlanSuggestion,
} from './planning';

export type StartLink =
  | { kind: 'epic'; key: string }
  | { kind: 'prd'; url: string }
  | { kind: 'rfc'; url: string }
  | { kind: 'design'; url: string };

const ATLASSIAN = /(^|\.)atlassian\.net$/i;

/** The links worth keeping: trimmed, each once, none empty or longer than a project file holds. */
export function keepLinks(urls: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of urls) {
    const url = raw.trim();
    if (url !== '' && url.length <= PLAN_LIMITS.url && !out.includes(url)) out.push(url);
  }
  return out;
}
const GOOGLE_DOC = /^(docs|drive)\.google\.com$/i;

function parseUrl(raw: string): URL | null {
  try {
    const url = new URL(raw.trim());
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
  } catch {
    return null;
  }
}

/** The epic key a pasted key or Jira link names: `GG-1305`, `…/browse/GG-1305`, `…?selectedIssue=GG-1305`. */
export function epicKeyOf(raw: string): string | null {
  const text = raw.trim();
  if (EPIC_KEY.test(text.toUpperCase()) && !/\s/.test(text)) return text.toUpperCase();
  const url = parseUrl(text);
  if (!url || !ATLASSIAN.test(url.hostname) || url.pathname.startsWith('/wiki')) return null;
  const browse = /\/browse\/([A-Za-z][A-Za-z0-9_]*-\d+)/.exec(url.pathname)?.[1];
  const selected = url.searchParams.get('selectedIssue');
  const key = (browse ?? selected ?? '').toUpperCase();
  return EPIC_KEY.test(key) ? key : null;
}

/** The Google Docs file id in a PRD link. */
export function googleDocId(raw: string): string | null {
  const url = parseUrl(raw);
  if (!url || !GOOGLE_DOC.test(url.hostname)) return null;
  return /\/d\/([A-Za-z0-9_-]{10,})/.exec(url.pathname)?.[1] ?? url.searchParams.get('id');
}

/** The Confluence page id in an RFC link: `/pages/123` or `?pageId=123`. Tiny `/wiki/x/…` links have none. */
export function confluencePageId(raw: string): string | null {
  const url = parseUrl(raw);
  if (!url || !ATLASSIAN.test(url.hostname)) return null;
  return /\/pages\/(\d+)/.exec(url.pathname)?.[1] ?? url.searchParams.get('pageId');
}

const isConfluence = (url: URL): boolean => ATLASSIAN.test(url.hostname) && url.pathname.startsWith('/wiki');

/** What a link the owner pasted to start a project is. Anything else on the web counts as a design link. */
export function classifyStart(raw: string): StartLink | null {
  const key = epicKeyOf(raw);
  if (key) return { kind: 'epic', key };
  const url = parseUrl(raw);
  if (!url) return null;
  const href = url.toString();
  if (GOOGLE_DOC.test(url.hostname)) return { kind: 'prd', url: href };
  if (isConfluence(url)) return { kind: 'rfc', url: href };
  return { kind: 'design', url: href };
}

/** Whether a host is, or is under, one of the design hosts. */
export function isDesignHost(hostname: string, hosts: readonly string[]): boolean {
  const host = hostname.toLowerCase();
  return hosts.some((entry) => {
    const want = entry.trim().toLowerCase();
    return want !== '' && (host === want || host.endsWith(`.${want}`));
  });
}

/** What a link found inside a document is, if anything Planning keeps: design links only from the design hosts. */
export function classifyFound(raw: string, designHosts: readonly string[]): LinkKind | null {
  const url = parseUrl(raw);
  if (!url) return null;
  if (GOOGLE_DOC.test(url.hostname) && googleDocId(raw)) return 'prd';
  if (isConfluence(url)) return 'rfc';
  return isDesignHost(url.hostname, designHosts) ? 'design' : null;
}

/** The design hosts of the project's first link-present node, else the defaults. */
export function designHostsOf(project: Pick<PlanProject, 'nodes'>): string[] {
  const node = project.nodes.find((n) => n.detector === 'link-present');
  return [...(node?.words['hosts'] ?? DEFAULT_WORDS['link-present']['hosts'] ?? [])];
}

/** The same link, ignoring case, a trailing slash, and the fragment. */
export const sameLink = (a: string, b: string): boolean => normalizeLink(a) === normalizeLink(b);
const normalizeLink = (raw: string): string => raw.trim().replace(/#.*$/, '').replace(/\/+$/, '').toLowerCase();

const hasLink = (links: PlanLinks, url: string): boolean =>
  [links.prd, links.rfc, ...links.design].some((own) => own !== null && sameLink(own, url));

/**
 * Links the PRD, the RFC and the epic point at that the project lacks and the owner has not turned down: an RFC or a PRD
 * only while the project has none, design links always. Each once.
 */
export function suggestionsFor(project: PlanProject): PlanSuggestion[] {
  const hosts = designHostsOf(project);
  const found: PlanSuggestion[] = [];
  const { prd, rfc, epic } = project.reads;
  if (prd.status === 'ok') {
    for (const url of prd.value.rfcLinks) found.push({ kind: 'rfc', url, from: 'prd' });
    for (const url of prd.value.designLinks) found.push({ kind: 'design', url, from: 'prd' });
  }
  const classify = (from: PlanSuggestion['from'], urls: readonly string[]) => {
    for (const url of urls) {
      const kind = classifyFound(url, hosts);
      if (kind) found.push({ kind, url, from });
    }
  };
  if (rfc.status === 'ok') classify('rfc', rfc.value.links);
  if (epic.status === 'ok') classify('epic', epic.value.links);
  const out: PlanSuggestion[] = [];
  for (const suggestion of found) {
    if (!parseUrl(suggestion.url)) continue;
    if (suggestion.kind === 'prd' && project.links.prd !== null) continue;
    if (suggestion.kind === 'rfc' && project.links.rfc !== null) continue;
    if (hasLink(project.links, suggestion.url)) continue;
    if (project.dismissed.some((url) => sameLink(url, suggestion.url))) continue;
    if (out.some((kept) => sameLink(kept.url, suggestion.url))) continue;
    out.push(suggestion);
  }
  return out;
}

/** "Checkout v2: the new flow!" -> "checkout_v2_the_new_flow"; "untitled" when nothing is left. */
export function snakeCase(title: string): string {
  const snake = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80)
    .replace(/_+$/, '');
  return snake || 'untitled';
}

/** `<EPIC>_<snake_case_title>.json`, without `<EPIC>_` until an epic is attached. */
export function projectFileName(title: string, epicKey: string | null): string {
  return `${epicKey ? `${epicKey}_` : ''}${snakeCase(title)}.json`;
}

/** The name to save under when `taken` already holds `wanted`: `name_2.json`, `name_3.json`… */
export function freeFileName(wanted: string, taken: ReadonlySet<string>): string {
  if (!taken.has(wanted.toLowerCase())) return wanted;
  const stem = wanted.replace(/\.json$/, '');
  for (let n = 2; ; n++) {
    const candidate = `${stem}_${n}.json`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}
