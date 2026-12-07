// The theme registry. A theme is two halves that share an id:
// - CSS: a block in theme/<id>.css that redefines the semantic tokens of index.css, under [data-theme='<id>'].
//   Hooks it may style: [data-surface='page' | 'chrome'] (the views, the sidebar and terminal), [data-panel] (a card),
//   [data-screen] (a preview card's screen), and the font-display and font-brand roles.
// - This record: what Settings shows and the terminal colours, which xterm cannot read from CSS.

import type { ITheme } from '@xterm/xterm';
import type { ThemeId } from '@shared/domain';

export interface Theme {
  label: string;
  blurb: string;
  xterm: ITheme;
}

export const THEMES: Record<ThemeId, Theme> = {
  default: {
    label: 'Default',
    blurb: 'Dense and calm. Dark slate with a sage accent.',
    xterm: { background: '#171717' },
  },
  fantasy: {
    label: 'Fantasy',
    blurb: 'A bound tome. Tooled leather, gilt type, parchment pages and inks.',
    xterm: {
      background: '#160e09',
      foreground: '#ead9b6',
      cursor: '#f1c76a',
      cursorAccent: '#160e09',
      selectionBackground: '#f1c76a40',
      black: '#2a1b12',
      red: '#d0604d',
      green: '#9cb86a',
      yellow: '#e0b050',
      blue: '#7c9cc4',
      magenta: '#b58cc4',
      cyan: '#7fb5a8',
      white: '#e9dcc0',
      brightBlack: '#8f7553',
      brightRed: '#ef7a62',
      brightGreen: '#b5d08a',
      brightYellow: '#f1c76a',
      brightBlue: '#9cb9dc',
      brightMagenta: '#cba6da',
      brightCyan: '#98cdbf',
      brightWhite: '#f6e7c8',
    },
  },
  future: {
    label: 'Future',
    blurb: 'A green phosphor terminal. Monospace, glow, scanlines.',
    xterm: {
      background: '#061008',
      foreground: '#3dfc6e',
      cursor: '#3dfc6e',
      cursorAccent: '#061008',
      selectionBackground: '#3dfc6e40',
      black: '#0d2614',
      red: '#ff6b4a',
      green: '#3dfc6e',
      yellow: '#ffbb33',
      blue: '#3dc5ff',
      magenta: '#f07ef0',
      cyan: '#33ffd6',
      white: '#c9f5d3',
      brightBlack: '#2a6b3c',
      brightRed: '#ff8d73',
      brightGreen: '#7dff9e',
      brightYellow: '#ffcf70',
      brightBlue: '#75d6ff',
      brightMagenta: '#f5a3f5',
      brightCyan: '#70ffe3',
      brightWhite: '#effff2',
    },
  },
  orchid: {
    label: 'Orchid',
    blurb: 'Purple and green, easy on the eyes. Aubergine, lavender type and a moss accent.',
    xterm: {
      background: '#190f1c',
      foreground: '#e4deed',
      cursor: '#95bf8b',
      cursorAccent: '#190f1c',
      selectionBackground: '#d6aaea40',
      black: '#332539',
      red: '#dc8b8d',
      green: '#8fc990',
      yellow: '#e5c379',
      blue: '#8baeda',
      magenta: '#ce9cd9',
      cyan: '#82cdcd',
      white: '#d4cedc',
      brightBlack: '#6e637c',
      brightRed: '#f7a3a5',
      brightGreen: '#a8e3a9',
      brightYellow: '#f6d795',
      brightBlue: '#a6c7f1',
      brightMagenta: '#e5b8ef',
      brightCyan: '#9ae0df',
      brightWhite: '#f0edf5',
    },
  },
};
