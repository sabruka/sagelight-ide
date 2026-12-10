// A document's status, as PRDs and RFCs write it: the "Document status" or "Status" row of a table first, then a
// `status:` line. Confluence pages arrive in storage format (XHTML); they are flattened to text first.

import { keepLinks } from '@shared/planning-links';

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
};

function decode(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name.startsWith('#x') || name.startsWith('#X')) return String.fromCodePoint(parseInt(name.slice(2), 16));
    if (name.startsWith('#')) return String.fromCodePoint(Number(name.slice(1)));
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

/**
 * Confluence storage format as plain text: each table row a `| cell | cell |` line, each status lozenge its title, each
 * block on its own line.
 */
export function storageToText(storage: string): string {
  return decode(
    storage
      // A status lozenge: <ac:structured-macro ac:name="status"><ac:parameter ac:name="title">Approved</ac:parameter>…
      .replace(
        /<ac:structured-macro[^>]*ac:name="status"[^>]*>([\s\S]*?)<\/ac:structured-macro>/gi,
        (_whole, inner: string) =>
          /<ac:parameter[^>]*ac:name="title"[^>]*>([\s\S]*?)<\/ac:parameter>/i.exec(inner)?.[1] ?? '',
      )
      .replace(/<ac:parameter[\s\S]*?<\/ac:parameter>/gi, '')
      // Each row on one line, whatever paragraphs its cells hold.
      .replace(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi, (_whole, row: string) => {
        const cells = [...row.matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi)].map((cell) =>
          (cell[1] ?? '')
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim(),
        );
        return `\n| ${cells.join(' | ')} |\n`;
      })
      .replace(/<\/(p|div|h[1-6]|li|table)>|<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

const clean = (value: string): string => value.replace(/\*/g, '').trim();

/** The status a document gives itself, or null. */
export function documentStatus(text: string): string | null {
  for (const name of ['Document status', 'Status']) {
    const row = new RegExp(`^\\s*\\|\\s*\\**\\s*${name}\\s*\\**\\s*:?\\s*\\|\\s*([^|\\n]*?)\\s*\\|`, 'im').exec(text);
    const value = row ? clean(row[1] ?? '') : '';
    if (value) return value;
  }
  const line = /^\s*\**\s*(?:document\s+)?status\s*\**\s*[:—-]\s*(.+)$/im.exec(text);
  const value = line ? clean(line[1] ?? '') : '';
  return value || null;
}

/** Every http(s) link in a storage-format page: anchors, link macros, and bare URLs in the text. */
export function storageLinks(storage: string): string[] {
  const found = [
    ...[...storage.matchAll(/href="([^"]+)"/gi)].map((m) => decode(m[1] ?? '')),
    ...[...storage.matchAll(/ri:value="([^"]+)"/gi)].map((m) => decode(m[1] ?? '')),
    ...[...storageToText(storage).matchAll(/https?:\/\/[^\s|<>"')\]]+/gi)].map((m) => m[0]),
  ];
  const out: string[] = [];
  for (const raw of found) {
    const url = raw.trim().replace(/[.,;]+$/, '');
    if (/^https?:\/\//i.test(url) && !out.includes(url)) out.push(url);
  }
  return keepLinks(out);
}
