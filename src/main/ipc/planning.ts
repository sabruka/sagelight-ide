import { ipcMain } from 'electron';
import { z } from 'zod';
import { IPC } from '@shared/ipc';
import { DETECTORS, EPIC_KEY, LINK_KINDS, PLAN_STATES, type PlanEdit } from '@shared/planning';
import type { PlanningService } from '../domain/planning-service';

const id = z.string().min(1).max(100);
const nodeId = z.string().min(1).max(64);
/** A board position: the board is large, not endless. */
const coordinate = z.number().finite().min(-100_000).max(100_000);
const webLink = z
  .string()
  .trim()
  .max(2000)
  .refine((value) => {
    try {
      return ['http:', 'https:'].includes(new URL(value).protocol);
    } catch {
      return false;
    }
  }, 'Use an http(s) link.');
const links = z.object({ prd: webLink.nullable(), rfc: webLink.nullable(), design: z.array(webLink).max(50) });
const epicKey = z.string().trim().toUpperCase().regex(EPIC_KEY, 'Use an epic key such as GG-1305.');
const state = z.enum(PLAN_STATES);

export const editSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('set-state'), nodeId, state: state.nullable() }),
  z.object({ type: z.literal('add-node'), label: z.string().max(200), x: coordinate, y: coordinate }),
  z.object({ type: z.literal('rename-node'), nodeId, label: z.string().max(200) }),
  z.object({ type: z.literal('delete-node'), nodeId }),
  z.object({ type: z.literal('move-node'), nodeId, x: coordinate, y: coordinate }),
  z.object({ type: z.literal('add-edge'), from: nodeId, to: nodeId }),
  z.object({ type: z.literal('delete-edge'), from: nodeId, to: nodeId }),
  z.object({ type: z.literal('set-detector'), nodeId, detector: z.enum(DETECTORS) }),
  z.object({
    type: z.literal('set-words'),
    nodeId,
    key: z.string().min(1).max(32),
    words: z.array(z.string().max(100)).max(100),
  }),
  z.object({ type: z.literal('set-after'), nodeId, after: nodeId.nullable() }),
  z.object({ type: z.literal('set-link-kind'), nodeId, link: z.enum(LINK_KINDS) }),
  z.object({ type: z.literal('set-title'), title: z.string().max(200) }),
  z.object({ type: z.literal('set-links'), links }),
  z.object({ type: z.literal('set-epic'), epicKey: epicKey.nullable() }),
  z.object({ type: z.literal('dismiss'), url: webLink }),
]) satisfies z.ZodType<PlanEdit>;

const editInput = z.object({ id, edit: editSchema });
const discoverInput = z.object({ link: z.string().trim().min(1).max(2000), title: z.string().max(200) });
const searchInput = z.object({ text: z.string().max(200) });
const createEpicInput = z.object({ summary: z.string().max(255), projectKey: z.string().max(20) });
const createInput = z.object({ title: z.string().max(200), epicKey: epicKey.nullable(), links });

export interface PlanningIpcDeps {
  planning: PlanningService;
}

export function registerPlanningIpc({ planning }: PlanningIpcDeps): void {
  ipcMain.handle(IPC.planning.list, () => planning.list());
  ipcMain.handle(IPC.planning.folder, () => planning.folder());
  ipcMain.handle(IPC.planning.open, (_event, input: unknown) => planning.open(id.parse(input)));
  ipcMain.handle(IPC.planning.refresh, (_event, input: unknown, kind: unknown) =>
    planning.refresh(id.parse(input), z.enum(['all', 'free']).default('all').parse(kind)),
  );
  ipcMain.handle(IPC.planning.discover, (_event, input: unknown) => {
    const { link, title } = discoverInput.parse(input);
    return planning.discover(link, title);
  });
  ipcMain.handle(IPC.planning.searchEpics, (_event, input: unknown) =>
    planning.searchEpics(searchInput.parse(input).text),
  );
  ipcMain.handle(IPC.planning.createEpic, (_event, input: unknown) =>
    planning.createEpic(createEpicInput.parse(input)),
  );
  ipcMain.handle(IPC.planning.create, (_event, input: unknown) => planning.create(createInput.parse(input)));
  ipcMain.handle(IPC.planning.remove, (_event, input: unknown) => planning.remove(id.parse(input)));
  ipcMain.handle(IPC.planning.edit, (_event, input: unknown) => {
    const parsed = editInput.parse(input);
    return planning.edit(parsed.id, parsed.edit);
  });
}
