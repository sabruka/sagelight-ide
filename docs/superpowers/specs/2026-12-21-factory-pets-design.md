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
