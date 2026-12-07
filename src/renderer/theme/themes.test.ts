import { describe, expect, it } from 'vitest';
import { THEME_IDS, type ThemeId } from '@shared/domain';
import baseCss from '../index.css?raw';
import fantasyCss from './fantasy.css?raw';
import futureCss from './future.css?raw';
import orchidCss from './orchid.css?raw';
import { THEMES } from './themes';

// ---------- the token blocks each surface paints with ----------

type Tokens = Readonly<Record<string, string>>;

function block(css: string, selector: string): Tokens {
  const start = css.indexOf(`${selector} {`);
  if (start === -1) throw new Error(`no ${selector} block`);
  const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start));
  return Object.fromEntries(
    [...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, name = '', value = '']) => [name, value.trim()]),
  );
}

const defaults = block(baseCss, "[data-theme='default']");
const fantasy = block(fantasyCss, ':scope');
const future = block(futureCss, ':scope');
const orchid = block(orchidCss, ':scope');

/** Every surface a theme paints, as the full set of tokens in force there. */
const SURFACES: Readonly<Record<string, Tokens>> = {
  default: defaults,
  'fantasy chrome': fantasy,
  'fantasy page': { ...fantasy, ...block(fantasyCss, "[data-surface='page']") },
  future,
  orchid,
};

// ---------- colour maths: WCAG contrast and OKLab distance ----------

type Rgb = readonly [number, number, number]; // linear sRGB, 0..1

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const clamp = (c: number) => Math.min(1, Math.max(0, c));
const gammaRgb = (r: number, g: number, b: number): Rgb => [toLinear(r), toLinear(g), toLinear(b)];

function parse(value: string, tokens: Tokens): Rgb {
  const ref = /^var\((--[\w-]+)\)$/.exec(value);
  if (ref) return parse(tokens[ref[1] ?? ''] ?? '', tokens);
  const hex = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(value);
  if (hex) {
    const [, r = '', g = '', b = ''] = hex;
    return gammaRgb(parseInt(r, 16) / 255, parseInt(g, 16) / 255, parseInt(b, 16) / 255);
  }
  const hsl = /^hsl\(([\d.]+) ([\d.]+)% ([\d.]+)%\)$/.exec(value);
  if (hsl) {
    const [h, s, l] = [Number(hsl[1]), Number(hsl[2]) / 100, Number(hsl[3]) / 100];
    const f = (n: number) => {
      const k = (n + h / 30) % 12;
      return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    };
    return gammaRgb(f(0), f(8), f(4));
  }
  const oklch = /^oklch\(([\d.]+)% ([\d.]+) ([\d.]+)\)$/.exec(value);
  if (oklch) {
    const [L, C, h] = [Number(oklch[1]) / 100, Number(oklch[2]), (Number(oklch[3]) * Math.PI) / 180];
    const [a, b] = [C * Math.cos(h), C * Math.sin(h)];
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    return [
      clamp(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
      clamp(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
      clamp(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
    ];
  }
  throw new Error(`cannot read colour ${value}`);
}

const luminance = ([r, g, b]: Rgb) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

function contrast(a: Rgb, b: Rgb): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** `top` at `alpha` over `under`, composited in gamma space as the browser does. */
function over(top: Rgb, alpha: number, under: Rgb): Rgb {
  const mix = (t: number, u: number) => alpha * toGamma(t) + (1 - alpha) * toGamma(u);
  return gammaRgb(mix(top[0], under[0]), mix(top[1], under[1]), mix(top[2], under[2]));
}

function oklab([r, g, b]: Rgb): Rgb {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function distance(a: Rgb, b: Rgb): number {
  const [[l1, a1, b1], [l2, a2, b2]] = [oklab(a), oklab(b)];
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
}

// ---------- what the owner reads ----------

const BODY_TEXT = ['--fg', '--fg-strong', '--fg-muted'];
const SURFACE_FILLS = ['--canvas', '--panel', '--raised', '--hover'];
const SIGNALS = ['--good', '--warn', '--bad', '--busy', '--info'];
const KINDS = ['--kind-jira', '--kind-slack', '--kind-pr', '--kind-issue'];

const colour = (tokens: Tokens, name: string) => parse(tokens[name] ?? '', tokens);
const pairs = <T>(list: readonly T[]) => list.flatMap((a, i) => list.slice(i + 1).map((b) => [a, b] as const));

/** The weakest value of `measure` over every pair, on the default theme: what a theme must not fall below. */
function defaultFloor(measure: (tokens: Tokens) => number[]): number {
  return Math.min(...measure(defaults));
}

describe.each(Object.entries(SURFACES))('the %s surface', (_name, tokens) => {
  it('defines every token the default theme defines', () => {
    expect(Object.keys(tokens)).toEqual(expect.arrayContaining(Object.keys(defaults)));
  });

  it.each(BODY_TEXT)('keeps %s at WCAG AA (4.5:1) on every surface fill', (text) => {
    for (const fill of SURFACE_FILLS) {
      expect(contrast(colour(tokens, text), colour(tokens, fill)), `${text} on ${fill}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each([...SIGNALS, ...KINDS])('keeps %s badge text at WCAG AA on its own tint', (signal) => {
    const fill = colour(tokens, '--panel');
    const tint = over(colour(tokens, signal), 0.1, fill);
    expect(contrast(colour(tokens, signal), tint)).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps primary button text at WCAG AA', () => {
    expect(contrast(colour(tokens, '--on-accent'), colour(tokens, '--accent-600'))).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps faint text no fainter than the default theme does', () => {
    const faint = (t: Tokens) => SURFACE_FILLS.map((fill) => contrast(colour(t, '--fg-faint'), colour(t, fill)));
    expect(Math.min(...faint(tokens))).toBeGreaterThanOrEqual(defaultFloor(faint) - 0.01);
  });

  it('keeps status signals and item kinds as far apart as the default theme does', () => {
    for (const group of [SIGNALS, KINDS]) {
      const gaps = (t: Tokens) => pairs(group).map(([a, b]) => distance(colour(t, a), colour(t, b)));
      expect(Math.min(...gaps(tokens)), group.join(' ')).toBeGreaterThanOrEqual(defaultFloor(gaps) - 0.005);
    }
  });
});

describe('the theme registry', () => {
  it('covers every theme id, each with CSS that restyles the tokens', () => {
    expect(Object.keys(THEMES).sort()).toEqual([...THEME_IDS].sort());
    const css: Record<Exclude<ThemeId, 'default'>, string> = {
      fantasy: fantasyCss,
      future: futureCss,
      orchid: orchidCss,
    };
    for (const [id, source] of Object.entries(css)) expect(source).toContain(`@scope ([data-theme='${id}'])`);
  });

  it.each(THEME_IDS)('gives the %s terminal readable text', (id) => {
    const { foreground = '#ffffff', background = '' } = THEMES[id].xterm;
    expect(contrast(parse(foreground, {}), parse(background, {}))).toBeGreaterThanOrEqual(4.5);
  });
});
