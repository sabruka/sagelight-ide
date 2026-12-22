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
