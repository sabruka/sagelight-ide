# Themes (branch feat/v1-themes, create it from feat/v1)

Goal: the owner wants three styles to choose from in Settings: **default** (today's look), **fantasy**, and **future**.
- Fantasy should feel like the owner's Elder Scrolls helper: `~/git_personal/mini-web-games/games/elder-scrolls-helper`.
- Future should feel like the owner's Fallout 4 helper: `~/git_personal/mini-web-games/games/fallout-4-helper`.

Read both helpers' styling first: `src/index.html`, `src/ui/**`, and anything else that sets colours, fonts, borders,
textures or motion. Write down each one's palette, type, surfaces and signature details before you write code. Those
two repos are **read-only** to you.

## Constraints
- Evoke the style only. Copy no game logos, art, icons, names or proprietary fonts into Sagelight. Fonts must be
  open-licence (OFL or similar) and **bundled locally**, with no CDN at runtime. If the helpers load a
  proprietary or CDN font, pick the closest open-licence alternative and name it in your report. You may add
  `@fontsource/*` packages; that is the only package.json change allowed.
- Usability does not drop:
  - the same dense layout and keyboard flow
  - body text meets WCAG AA contrast in every theme
  - status signals (CI failing/passing, source chips, session status dots, Ready to pick up, changed) stay
    distinguishable in every theme
  - decorative motion (CRT flicker, scanlines) is subtle and off under `prefers-reduced-motion`
- Switching is live, with no reload, and persists across restarts.

## Data shape (decided)
- `src/shared/domain.ts` gets `export const THEME_IDS = ['default', 'fantasy', 'future'] as const; export type ThemeId = (typeof THEME_IDS)[number];`
  and `AppSettings.theme: ThemeId`. You may edit these shared lines. Update `DEFAULT_SETTINGS`
  (`theme: 'default'`), the persistent settings store and its parsing (a stored file with no `theme` reads as
  `'default'`), the in-memory store, and the renderer dev fake API.
- Renderer: a registry `src/renderer/theme/themes.ts`, `Record<ThemeId, { label; blurb; xterm: ITheme; ... }>`.
  One hook or effect sets `document.documentElement.dataset.theme` from settings. Themes are CSS overrides of the
  **semantic tokens** in `src/renderer/index.css` under `[data-theme='fantasy']` and `[data-theme='future']`, one
  CSS file per theme in `src/renderer/theme/`.
  - About 55 class uses still name raw palettes (`neutral-*` and similar) instead of semantic tokens. Migrate the ones
    that must change per theme to semantic tokens, so each colour decision lives in one place. Do not keep a
    parallel override of Tailwind's raw palette.
- The xterm instances in `src/renderer/features/terminals/**` take their colours from the registry and update live.
- Settings gets an **Appearance** section at the top: three swatch cards, each a small live preview of that theme,
  with the selection saved through `settings.update({ theme })`.

## Bar
- The gates in common.md pass.
- Unit tests: the registry covers every `ThemeId`; settings parsing defaults a missing theme to `'default'`.
- e2e (background mode): pick Future in Settings and `<html data-theme>` changes. After a relaunch with the same
  userData, it is still Future.
- Visual proof: headless Chromium against the fake-mode renderer (`src/renderer/dev/README.md`). Save the Inbox,
  Settings and Agents views for each theme to `docs/screenshots/themes/<theme>-<view>.png` (9 files). Look at every
  one yourself and fix anything ugly, illegible or broken before reporting. Commit them.
- Report: what you took from each helper (palette, fonts, details), and the open-licence fonts chosen with their licences.
