# Factory and pets: design

## Why

The owner wants a playful, glanceable view of their work: pets carrying their tickets through the team's Jira flow.
Pets are drawn in black, white and grey so the white and grey can take each task's colour. "We'll iterate later":
this is the first cut, so the areas are plain circles.

## What the owner asked for

1. Remove the current pets (the 68 bundled VPets) and add three new ones: a slime with spindly arms, a puppy and a
   kitten.
2. Each pet has three 2-frame animations: IDLE (waiting), MOVE (walking while carrying something; the object is not
   drawn), PLAY (playing with something; the object is not drawn).
3. Pets are black and white with grey shading. In Settings the owner picks one, shown black and white.
4. Each task (a ticket group keyed by its Jira key, or by an arbitrary key for a task with none) gets a random colour
   and a shade of it. In the Factory, a pet's white becomes the task's colour and its grey the shade.
5. A new **Factory** tab sits between Planning and Workspace Maintenance. It shows five areas, circles with the step's
   name under them: Awaiting Development → In Development → In QA → In Review → Shipped.
   - A task in Intake that nobody has picked up is a brown package in Awaiting Development.
   - An active task is a pet in its colour at its step.
   - When an agent is working on the task, its pet walks back and forth between the current step and the next one,
     moving boxes from the first to the second.
   - When the task waits on someone other than the owner, its pet idles next to a box.

## Calls made without the owner (flagged in the report)

- **Colour.** "Random" means a stable random: a hash of the task's key picks the hue, so a task keeps its colour across
  restarts. Body `hsl(h 70% 62%)`, shade `hsl(h 55% 38%)`. Black stays black.
- **What a work item's pet does** (owner's rule: PLAY is any active work on the item that doesn't move it to the next
  area):
  - **carrying** (MOVE, walking to the next area and back): an agent is working on it. In the Workspace that is agent
    state `working`.
  - **playing** (PLAY beside its box): a session is open on it but its agent is not working (`waiting`, `done`, `idle`),
    or it is open in iTerm or Herdr, which report only that a session is open.
  - **waiting on others** (IDLE beside its box): see below.
  - **idle** (IDLE beside its box): active and the owner's, with no session open.
- **Which items are work items.** Jira tickets and GitHub PRs, gathered by Jira key, as Intake's related sets already
  do (`jiraKeysOf`). A PR naming no key is its own work item, keyed by its external id. Slack messages are work items
  too (owner's answer), keyed by their item id and named by their title: one the owner added or pinned, or with a
  session open, is In Development; any other is a package in Awaiting Development. Alerts stay out. Hidden items
  (parked, snoozed, dismissed) stay out.
- **Step of a task.** From the ticket's status: Backlog and Selected for Development → Awaiting Development; In
  Progress → In Development; In QA → In QA; In Review → In Review; Done → Shipped. Won't Do and Icebox leave. A task
  with no ticket: a PR the owner wrote → In Review (a draft → In Development); a PR they are asked to review → In
  Review.
- **Waiting on someone else:** the ticket is held by someone else (`heldBySomeoneElse`), or the task's only open work
  is a PR the owner wrote that is waiting on reviewers (no approval, no changes requested).
- **The pet species** in the Factory is the one picked in Settings; with none picked, the slime.
- **The corner pet stays.** The picked pet idles in black and white in the window's corner as before; None hides it.
  The `PETS_SHOWN` flag and the Coming Soon! banner go.
- **Reduced motion:** pets stand still at their step and keep their 2-frame animation.

## Shape

- `src/shared/pets.ts`: `PET_IDS = ['slime', 'puppy', 'kitten']`, `PetId`, `PET_NAMES`. Settings' `pet` is
  `PetId | null`; any other saved value reads as null.
- `src/renderer/features/pet/figures.tsx`: the only way the app draws pets and packages: `PetFigure` (pet, pose, frame,
  size, palette, facing) and `PackageFigure`. Behind it, each pet is side-on SVG vector art in its own file
  (`slime.tsx`, `puppy.tsx`, `kitten.tsx`, shared shapes in `parts.tsx`) with a `STANCES` table of two frames per pose.
  Every fill is one of three paints: body (white), shade (grey) and ink; the palette swaps body and shade.
- `src/renderer/features/factory/scene.ts`: pure `factoryScene(input) → FactoryScene`, unit-tested.

  ```ts
  type FactoryStep = 'awaiting' | 'development' | 'qa' | 'review' | 'shipped';
  type WorkerActivity = 'carrying' | 'playing' | 'waiting-on-others' | 'idle';
  interface FactoryTask {
    key: string; // Jira key, the PR's external id, or the Slack item's id
    title: string;
    step: FactoryStep;
    colour: { body: string; shade: string };
    worker: WorkerActivity | null; // null: a package, nobody has picked it up (or it shipped)
  }
  ```
- Agent state per item: each Workspace Space records the item it was opened for (`itemId`, optional, persisted), so
  the renderer joins Spaces to tasks without parsing names.
- `FactoryView.tsx`: the floor, an HTML stage with the areas placed absolutely (see Interaction below). Pets and
  packages draw only through `pet/figures.tsx` (`PetFigure`, `PackageFigure`).

## Interaction (second round)

The owner asked: hovering a pet shows the ticket it works on; clicking a pet, or a package awaiting, offers the same
actions as its row in Intake; the areas spread round the screen, and dragging one by its name moves it.

- **Floor as HTML.** Each task is a `<button>` wrapping its figure, named `KEY: title, activity`, so `HoverCard`,
  `Popover`, `Menu` and keyboard focus work as elsewhere. Only names, tasks and `+N` take the pointer.
- **Hover card**, at once on hover or focus: the key (or Slack), the ticket's Jira status or a lone PR's state on
  GitHub (`FactoryTask.status`), the title, and the activity.
- **Actions**, one `Menu` in a `Popover`: per entry (`FactoryTask.members`, the ticket first, then its PRs) its row's
  primary, the `moreActions`, then Show in Intake; a section per entry when there are several. The machinery is
  Intake's, moved to `intake/item-actions.tsx` (`useItemActions`, `ItemPanel`, `ItemNotice`), which Intake and the
  Factory both use: the same panels, spinner, notices and launches. Closing the popover cancels its panel (a launch
  plan is discarded, as No). Show in Intake leaves the item in `intake/show-in-intake.ts`, which Intake reads as it
  opens.
- **Layout**: `AppSettings.factoryLayout`, each step's centre as fractions of the floor (`@shared/factory`), a step
  missing or off the floor reading as its default. The default is a loop: Awaiting Development top-left, In
  Development top-middle, In QA right, In Review bottom-middle, Shipped bottom-left. `layout.ts` turns fractions into
  pixels, keeping each circle and name on the floor. Dragging a name (pointer capture) moves the area live and saves
  on release; Reset layout restores the default.
- **Walking**: a carrying pet walks the straight line to just outside the next area's circle and back (CSS animating
  `left`/`top`, so the hover card and popover inside it place correctly), showing its figure facing out, then its
  figure facing back. It pauses while hovered, focused or open. Reduced motion: it stays put.

## Removed

The bundled pets (`resources/pets`), `scripts/port-vpets.mjs`, the pet library and its IPC, the owner's pets folder,
the `extraResources` entry, `PETS_SHOWN` and the Coming Soon! banner.

## Five paints, sleep and the VPet tracer (third round)

The owner asked for richer pet art: "up to 5 colours (all greyscale for now) for shadows, textures, etc. in the vein of
how it works with the vpet-rpi today", a pose for sleeping, the Slirdy retraced in those five colours, and Slosslady.

- **Palette.** `Palette` (`pet/parts.tsx`) has five slots, one per rpi_vpet bitmap layer: `main` (primary: the body
  or clothes), `light` (secondary: a face, a belly, a muzzle, paws), `ink` (tertiary: outlines, eyes, lines),
  `shade` (quaternary: shadows, the far side, markings, hair) and `shine` (quinary: highlights, the shine in an eye).
  Every fill and stroke of every pet and of the package is one of them; `figures.test.tsx` and the e2e colour checks
  hold it.
- **Greys and hues.** `GREYSCALE` is `#b4b9c1`, `#f3f4f6`, `#111111`, `#737a85`, `#ffffff`. A Factory task carries a
  hue (`FactoryTask.hue`, from its key's hash) and `paletteOfHue(h)` dresses its pet: main `hsl(h 70% 62%)`, light
  `hsl(h 78% 83%)`, shade `hsl(h 50% 37%)`, shine `hsl(h 100% 96%)`, ink `#111111` (rpi_vpet's art direction: ink is
  never a tint of the fills). Packages keep their cardboard browns.
- **Hand-drawn pets.** The slime is shaded round its lower rim, lit and glossy on its back, with bubbles inside; its
  top is a curl rising from the crown rather than a fin. The puppy has a pale muzzle, chest and paws, a patch over its
  eye and a spot on its back. The kitten is a tabby with stripes on its brow, cheek and back, pale ears inside, muzzle
  and paws, and a dark tail tip.
- **SLEEP** (`PET_POSES`: idle, move, play, sleep). Hand-drawn pets lie down: the slime puddles with its arms tucked,
  the puppy rests its chin on its paws, the kitten curls with its tail round in front. Eyes shut (`Mood` 'asleep'), the
  two frames breathe, and an outlined Z drifts up. `FourLegStance.nod` tips a head down on its own.
- **Tracer.** `scripts/trace-vpet/trace.mjs <id>` replaces `scripts/trace-slirdy`. It reads rpi_vpet's JSON layers
  directly, so each layer is its paint exactly and no colour separation is needed, from a copy in
  `scripts/trace-vpet/pets/` holding only the traced frames. It keeps the smoothing that worked: planar chains with
  pinned triple points, Taubin smoothing, diagonal joins, sharp corners only on long main-and-ink runs, small shapes
  grown back to area, quadratic B-splines. One placement per pet: default_0's middle on the box's, its feet on the
  ground, the largest scale up to the Slirdy's 0.66 that keeps every frame inside (Slosslady: 0.5). Effects drawn in
  shine alone (a sleeper's Z) get a two-cell ink ring and light smoothing, so they show on light floors as well as
  dark. The pets share `pet/traced.tsx`, which stacks the five paths.
- **Frames.** Idle from `default` (the Slirdy's 0 and 2, Slosslady's 0 and 1), move from `walk` (steady steps with a
  sleeve held forward, for carrying; `chase` hops, and Slosslady's two chase frames barely differ), play from
  `playing` (the Slirdy's 0 and 1, Slosslady's 2 and 7, which differ most), sleep from `sleeping` 0 and 1.
- **Slosslady** joins `PET_IDS` as "Slosslady", with no locking yet.

## Dropdown, keys and the corner pet's moods (fourth round)

The owner asked: "The pet selection should be a drop-down." "Add a text-box under 'Pet' which allows the user to enter a
key to unlock new pets. Keys are going to be stored in the repository, but make sure you hash them (at my request) so
we can't see them when looking at the code." "The top-right pet animation should show the general state of work;
sleeping when not doing anything (user hasn't entered done anything in a while), idle when waiting for something,
playing when one or more agents are actively working on something, etc."

- **Dropdown.** The Pet tiles become a button showing the picked pet and a `Menu` in a `Popover`, None first, each item
  the pet idling in greyscale. `Menu` gained `graphic` (drawn where the icon goes) and `checked` (a `menuitemradio`,
  ticked, where focus starts), so it keeps the app's look and keys: arrows or j/k move, Enter picks, Escape closes.
- **Keys.** `PET_KEYS` (`src/shared/pets.ts`) maps the SHA-256 of each key, trimmed and lowercased, to the pet it
  unlocks; `LOCKED_PETS` is its pets, and `availablePets(unlocked)` what the dropdown lists. Main checks a key
  (`settings.unlockPet`, `petForKey` in `src/main/domain/pet-keys.ts`), because main owns settings: `unlockedPets` is
  not in the renderer's patch schema, so only a key that fits adds to it. A fit saves the pet as unlocked and picks it
  ("Unlocked Slosslady"); anything else answers "That key doesn't unlock anything." and names no pet. On load an
  unknown or never-locked id drops out of `unlockedPets`, and a locked pet saved without its unlock reads as None. The
  hash keeps the key from casual reading; it is not a secret. Slosslady is the first locked pet.
- **Tests without the key.** Unit tests hash a made-up key inside the test and pass that table in. The e2e spec makes
  up a key per run and hands main only its hash through `SAGELIGHT_TEST_PET_KEYS`, which adds to `PET_KEYS`.
- **Corner moods.** `cornerPet` (`pet/corner.ts`), a pure function of the Spaces' agent states, the owner's last input,
  now and a recent click, first match wins:
  1. any agent `working` → PLAY, "2 agents working";
  2. clicked → PLAY, "playing";
  3. no keyboard, pointer or wheel input in the window for `SLEEP_AFTER_MS` (5 min) → SLEEP, "asleep";
  4. otherwise IDLE: "1 agent waiting on you" while any waits, else "idle".
  A click plays either way, so 1 and 2 differ only in the label. The label joins the pet's name: "Slirdy · asleep".
  Input listeners only note the time; the pet reads it with the time on its existing 400 ms frame flip, so it renders
  no more often than before and wakes within a frame of the next input.
- **No MOVE on a finished turn.** "etc." left room for one more mood, such as a short walk when a Claude finishes.
  Skipped: the Workspace tab already glows green when a Claude finishes out of sight, and a two-second walk would add
  transition tracking for a signal that is easy to miss.

## Crews, pairs, objects and the flow's order (fifth round)

The owner asked: "When a ticket is in a certain state, put one to three pets moving back and forth from the current
state to the next state, following semi-random paths in rough curves from one state to the next. When a pet is WORKing
on a task in one state, put two pets instead of one, both on opposite sides of the task object and facing the object."
Then: "Normal tasks/stories/etc should be a pile of small materials while they're in Intake and In Development. Pets
moving them from In Development to In Review are then moving boxes. The tasks should be boxes from thereon out.
Similarly, pets moving those tasks from In Review to In QA are moving SHINY boxes at that point. Bugs should be shown by
a sick face with a thermometer [...] 'sick face with thermometer' -> 'healing/resting face' -> 'happy face'." And: "the
high-level flow of ALL tickets should follow Intake -> In Dev -> In Review -> In QA -> Shipped".

- **The flow's order.** `FACTORY_STEPS` is awaiting, development, review, qa, shipped, matching `FLOW_STEPS`. The first
  area is labelled Intake but keeps the id `awaiting`, so a saved `factoryLayout` keeps every area's spot with no
  migration. The default layout swaps In Review and In QA, so the loop reads in the new order. A layout the owner saved
  keeps its spots, old default ones included.
- **The scene decides who is where** (`scene.ts`). `FactoryTask` gains:
  - `crew`: how many pets. Carrying: 1 to 3 from the key's hash, raised to the number of Workspace agents working on
    the task, capped at 3. Playing: 2. Idle or waiting: 1. No worker: 0. Agents are now counted (`agentsOn`), not just
    noticed.
  - `object`: its look here, and `carried`: its look at the next step while carrying, else null.
- **Looks by position, not name.** `STAGES = [0, 0, 1, 2, 2]` maps each area's place in the flow to a stage, and `LOOKS`
  gives each kind three looks: a task is materials, box, shiny box; a bug is sick, resting, happy. So the stages read
  literally: materials or a sick face in Intake and In Development; a box or a resting face carried out of In
  Development and sitting in In Review; a shiny box or a happy face carried out of In Review and sitting in In QA and
  Shipped. The carried load takes the next area's look ("the object becomes a box as it leaves Development"), and so
  does the pile it leaves at the next area; the object at home keeps this area's look. A Backlog task carried into In
  Development stays materials.
- **Kind.** Jira items carry `issueType` (the API reads `issuetype.name`; the Claude scout's schema asks for it,
  optional, so older answers still parse). `/\b(bug|defect)s?\b/i` is a bug; any other known type is a task. A PR alone,
  a Slack message, or a ticket with no type is unknown and keeps the brown package everywhere. A PR under a ticket
  shares its task, so it takes the ticket's type.
- **Objects** (`pet/materials.tsx`, `pet/shiny-box.tsx`, `pet/bug-face.tsx`, behind `ObjectFigure({ look, frame,
  palette })` in `figures.tsx`, which replaces `PackageFigure`). Each is drawn in the task's five paints; a package
  keeps `PACKAGE_PALETTE`. The box is the package drawing in the task's paints. The shiny box adds a glint streak that
  sweeps from left to right and sparkles that move, on the 400 ms frame flip. The three faces share one head, so they
  share one file: the sick face has heavy lids, worried brows, a thermometer and a bead of sweat that slides; the resting
  face has shut eyes, an ice pack that shifts and a plaster; the happy face grins and hops beside a twinkle.
  `figures.test.tsx` holds every look to its five paints and every moving look to two different frames.
- **Geometry** (`layout.ts`, pure). `pairIn(cell)` puts the object mid-cell with a pet either side, tucked 14 px in, the
  left one facing right and the right one facing left. `walkOf(from, next, slot)` puts each task's pile just outside
  the next circle, turned round it by its slot in its area (0, +1, −1, +2… × 0.34 rad), so piles from one area never
  stack. `crewEnds` spreads a crew 14 px apart across its way at both ends.
- **Paths** (`paths.ts`, pure). `curveOf(from, to, seed, bounds)` is a cubic Bézier whose two bends sit 20–40 % and
  60–80 % along the line and swing off it: both to one side (a bow, 10–32 % of the length) or, a third of the time, to
  opposite sides (a snake, 22–34 %, since its swings partly cancel). Bends are clamped to the floor less a pet's size,
  so the curve stays on the floor (a Bézier stays within its control points). The seed is `hashOf(key, pet, trip)`
  (mulberry32 from there), so tests replay a curve and every trip differs.
- **Animation** (`shuttle.ts`). One `requestAnimationFrame` loop for every walking pet writes `left`, `top`,
  `data-facing` and `data-leg` straight onto its element: no React render per frame. Each frame it re-derives the
  pet's curve from the areas' current centres, so a crew follows an area while it is dragged without jumping. A pet
  walks out and back along one curve (smoothstep, so it slows to put a load down and turn), then takes the next
  trip's curve. Its facing follows the curve's heading with a 30 % margin, so a bend never sets it flickering; CSS
  mirrors its figure and its load. It holds its load out going and comes back empty-handed. Members start spread
  along the way with a little jitter and walk at their own pace (0.85–1.15 × 70 px/s), so a crew drifts rather than
  marching in step. A pet stops while hovered, focused or holding its open actions. Reduced motion: the loop stops,
  even pets stand at home and odd ones at the far end; turning it off starts the loop again. Left and top rather than
  `offset-path` or a transform, because either would make the pet the containing block for its fixed hover card.
- **Actions.** Every pet is a button with the task's card and menu; the menu opens by the pet clicked. Only the first
  is in the tab order and the accessibility tree; the rest repeat it for the pointer.
- **Hues.** `hashOf` now finishes FNV-1a with MurmurHash3's mix. Plain FNV gave consecutive keys two hues (PLAT-480 to
  PLAT-491 alternated 165 and 346), and a crew is only told from its neighbour by colour. Every task's colour changes
  once with this release, then holds as before.
- **Looked at, then tuned** (a busy floor of 14 tasks in a throwaway spec, a frame strip and an onion skin of twelve
  frames): piles from one area stacked on one spot, so they now spread round the circle by slot; a pair overlapped
  its neighbour's cell, so it tucks in closer; shiny-box sparkles disappeared at 30 px, so they grew; and neighbouring
  keys shared a colour, hence the hash.

## Everything inside its circle (sixth round)

The owner: "Make sure the icons land squarely within the state areas." Objects sat across a circle's edge, a pair's
outer pets hung over it, a busy area's cells ran past it, and piles sat just outside the next area by design.

- **The fitting rule** (`fit.ts`, pure). Each thing at rest is a box: a package (50 × 50), a pet by its object, a
  carrying crew of 2 or 3 in a row behind it (76, 86 or 96 × 54), a pair (110 × 54), and the **+N** chip (50 × 50).
  `fit` lays the boxes in rows, in order, each row centred and as tall as the tallest box, each box on its row's floor.
  For each number of rows a min-max split (dynamic programming over row breaks) keeps the furthest corner nearest the
  centre. The fewest rows that fit the 100 px circle win, so two pets stand side by side. Otherwise the split that
  reaches least far wins. Every box keeps 6 px inside the circle, and none overlap.
- **Grow, then shrink, then count.** A circle grows from 100 px to fit its things at full size, up to the cap
  `largestOn(floor)`: the largest radius, at most 150 px, at which the default layout's areas and names stay a name's
  gap apart on this floor. That is 150 px in a 1280 × 820 window, about 109 px at 960 × 640, and 100 px at the
  900 × 600 minimum. Past the cap, the area's things are drawn smaller, all at one scale, down to 60 % (a pet at
  32 px still reads as itself). Past that, the most that fit show, and a **+N** chip takes a box for the rest. In a
  1280 × 820 window an area holds 34 lone pets, 24 crews of three or 22 pairs before it counts.
- **Piles** (`planFloor`, `layout.ts`). A crew's loads pile inside the next circle, in a box of their own, packed with
  that area's tasks, so they never cover them. Piles take room first, so every shown crew has somewhere to put its
  loads, and they come last in the rows. The circle then turns over left to right, top to bottom, or both, whichever
  puts the piles nearest the area the crews come from. The crew stands on that side of its pile.
- **Crew ends** (`walkOf`). A crew stands in a row by its object at home and by its pile, the first pet nearest, the
  rest 10 px behind each other. It walks drawn at the smaller of its two areas' sizes, and its pile is drawn so too,
  each bottom-centred in the room drawn for it, so both ends stay inside their circles. Walking pets in between cross
  the floor freely.
- **Proof.** `fit.test.ts` loops 0 to 40 boxes of six mixes (pets, crews, pairs, packages, all of them, random sizes)
  through caps of 100 to 240 px. Every box is inside the circle less the margin, none overlap, the circle grows before
  anything shrinks, and rows read in order. `layout.test.ts` runs busy scenes through `planFloor` at four floor
  sizes and two layouts: every resting box and both ends of every crew lie inside their circles, and piles never cover
  a task. The e2e seeds 15 tasks in In Development and measures every resting pet and object from the DOM, the pair
  and the pile included, at rest, during a drag and in a 960 × 640 window.
- **Looked at, then tuned** (1, 6, 15 and 30 tasks in one area, and a busy floor, with reduced motion so crews stand
  at both ends). The first look was clean inside the circles, but the **+N** chip shrank to 12 px, so it keeps 14 px.
  A 960 × 640 window overlapped grown circles, so the cap became floor-aware. A small crew from a busy area dropped a
  full-size box, so its pile is drawn at its size.
