import { describe, expect, it, vi } from 'vitest';
import { editSchema } from './planning';

vi.mock('electron', () => ({ ipcMain: { handle: () => undefined } }));

describe('planning edit schema', () => {
  it('takes each edit the board sends', () => {
    expect(editSchema.parse({ type: 'set-state', nodeId: 'prd', state: 'not-needed' })).toEqual({
      type: 'set-state',
      nodeId: 'prd',
      state: 'not-needed',
    });
    expect(editSchema.parse({ type: 'set-epic', epicKey: ' gg-1 ' })).toEqual({ type: 'set-epic', epicKey: 'GG-1' });
    expect(editSchema.parse({ type: 'move-node', nodeId: 'qa', x: 1.5, y: -2 })).toMatchObject({ x: 1.5 });
  });

  it('refuses unknown states, detectors, links that are not web links, and endless coordinates', () => {
    expect(() => editSchema.parse({ type: 'set-state', nodeId: 'prd', state: 'queued' })).toThrow();
    expect(() => editSchema.parse({ type: 'set-detector', nodeId: 'prd', detector: 'chrome' })).toThrow();
    expect(() =>
      editSchema.parse({ type: 'set-links', links: { prd: 'javascript:alert(1)', rfc: null, design: [] } }),
    ).toThrow();
    expect(() => editSchema.parse({ type: 'move-node', nodeId: 'qa', x: Infinity, y: 0 })).toThrow();
    expect(() => editSchema.parse({ type: 'set-epic', epicKey: 'not a key' })).toThrow();
    expect(() => editSchema.parse({ type: 'wipe-everything' })).toThrow();
  });
});
