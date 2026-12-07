# App icon and a purple-and-green theme (branch feat/look-round2, create it from main)

Owner's requests, verbatim:
> 3. Change the icon to /Users/nathan.pitre/Downloads/icon.svg
> 4. Add a "purple and green" theme that's easy on the eyes.

A second worker is changing the inbox, settings and GitHub areas on another branch. Stay in these files:
- `src/renderer/theme/**`, `src/renderer/index.css`, `features/settings/Appearance.tsx`
- `THEME_IDS` in `@shared/domain`
- `src/main/index.ts` (icon only)
- the sidebar logo
- `resources/`, `build/`, `electron-builder` config
- `src/renderer/dev/screenshots.mjs` (theme list only)
- the design doc's theme and icon lines

## Icon
- The source is a single-path SVG, 1254×1254: a dark green (#123524) glyph on a transparent background. Copy it into the repo (e.g. `resources/icon.svg`).
- On a dark Dock, #123524 on transparent is nearly invisible (about 1.3:1). So render it on a macOS-style rounded-square plate in a light sage, with the glyph at about 80% of the plate.
  - Render both the bare glyph and the plate version headlessly (Playwright chromium, never a visible window).
  - Look at both on dark and light backgrounds, keep the plate version unless it looks wrong, and report both paths.
- Outputs:
  - `build/icon.png`, 1024×1024, which electron-builder turns into .icns and .ico later. Point the builder config at it if needed.
  - A runtime PNG in `resources/` (asar-unpacked if needed).
- Runtime:
  - macOS: `app.dock.setIcon(...)` in dev runs, so `make run` shows it. Skip it in background mode (the Dock is hidden there).
  - Windows/Linux: the BrowserWindow `icon` option.
  - Neither may take focus.
- Sidebar logo: replace the leaf with the new glyph as an inline SVG using `currentColor`, so every theme colours it.

## Theme
- Add a fourth theme, id `orchid`, label "Orchid": purple and green, easy on the eyes. Read the existing themes for the token set and for how fantasy and future override them.
- Direction:
  - dark and low glare
  - deep aubergine background, slightly lifted plum surfaces
  - soft lavender-white text, never pure white
  - muted lavender secondary text
  - a sage/moss green accent for primary actions, focus rings and "good"
  - a soft orchid purple for selection and info
  - warn and bad muted too, but still clearly distinct
- No neon, no pure black, no saturated reds. Body font as default (no novelty fonts).
- It must pass `tokens.test.ts` and `themes.test.ts` (contrast checks). Add a preview card in Appearance. The saved theme still paints from the first frame.
- Screenshots: add orchid to the `themes` shot and run `node src/renderer/dev/screenshots.mjs themes`. Look at Inbox, Settings and Agents in orchid. Judge the theme on real screens, not tokens: no muddy contrast, and selection must stay visible.

## Bar
- Gates in common.md (base `main`; there is no feat/v1).
- e2e: picking Orchid applies it and survives a relaunch (extend the themes spec). The app icon is set in dev mode: assert it through a recorded call or a unit test on the icon-path helper. Never show a window.
- Report the screenshot paths and both icon renders.
