import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { IsoDate } from '@shared/domain';
import { applyEdit, newProject } from '@shared/planning-engine';
import { expandHome, JsonProjectStore } from './json-project-store';

const AT = '2026-12-10T09:00:00.000Z' as IsoDate;
const links = { prd: null, rfc: null, design: [] };

let dir: string;
let folder: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'sagelight-planning-'));
  folder = join(dir, 'Sagelight Planning');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('JsonProjectStore', () => {
  it('makes the folder on the first save and lists nothing before', () => {
    const store = new JsonProjectStore(() => folder);
    expect(store.list()).toEqual([]);
    const name = store.save(newProject({ id: 'p1', title: 'Checkout v2', epicKey: null, links, now: AT }));
    expect(name).toBe('checkout_v2.json');
    expect(readdirSync(folder)).toEqual(['checkout_v2.json']);
    expect(store.list()).toEqual([{ id: 'p1', title: 'Checkout v2', epicKey: null, fileName: 'checkout_v2.json' }]);
  });

  it('round-trips a project, and renames the file when an epic is attached', () => {
    const store = new JsonProjectStore(() => folder);
    const project = newProject({ id: 'p1', title: 'Checkout v2', epicKey: null, links, now: AT });
    store.save(project);
    expect(store.load('p1')?.project).toEqual(project);

    const attached = applyEdit(project, { type: 'set-epic', epicKey: 'GG-1305' }, AT);
    expect(store.save(attached)).toBe('GG-1305_checkout_v2.json');
    expect(readdirSync(folder)).toEqual(['GG-1305_checkout_v2.json']);
    expect(store.load('p1')?.fileName).toBe('GG-1305_checkout_v2.json');
  });

  it('numbers a second project with the same name instead of overwriting the first', () => {
    const store = new JsonProjectStore(() => folder);
    store.save(newProject({ id: 'p1', title: 'Checkout', epicKey: null, links, now: AT }));
    expect(store.save(newProject({ id: 'p2', title: 'checkout', epicKey: null, links, now: AT }))).toBe(
      'checkout_2.json',
    );
    expect(
      store
        .list()
        .map((p) => p.id)
        .sort(),
    ).toEqual(['p1', 'p2']);
  });

  it('keeps a project whose file was renamed in a different case', () => {
    const store = new JsonProjectStore(() => folder);
    const project = newProject({ id: 'p1', title: 'Checkout', epicKey: 'PLAT-1', links, now: AT });
    expect(store.save(project)).toBe('PLAT-1_checkout.json');
    renameSync(join(folder, 'PLAT-1_checkout.json'), join(folder, 'plat-1_checkout.json'));

    const renamed = applyEdit(project, { type: 'rename-node', nodeId: 'pitch', label: 'Pitch' }, AT);
    expect(store.save(renamed)).toBe('PLAT-1_checkout.json');

    expect(readdirSync(folder)).toEqual(['PLAT-1_checkout.json']);
    expect(store.load('p1')?.project.nodes[0]?.label).toBe('Pitch');
  });

  it('never overwrites a .json file at the name it wants, even one that does not parse', () => {
    const store = new JsonProjectStore(() => folder);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'checkout.json'), '{half written');
    writeFileSync(join(folder, 'Checkout_2.json'), '');

    expect(store.save(newProject({ id: 'p1', title: 'Checkout', epicKey: null, links, now: AT }))).toBe(
      'checkout_3.json',
    );
    expect(readFileSync(join(folder, 'checkout.json'), 'utf8')).toBe('{half written');
    expect(readFileSync(join(folder, 'Checkout_2.json'), 'utf8')).toBe('');
  });

  it('skips files that are not projects, and refuses to load a broken one', () => {
    const store = new JsonProjectStore(() => folder);
    store.save(newProject({ id: 'p1', title: 'Checkout', epicKey: null, links, now: AT }));
    writeFileSync(join(folder, 'notes.json'), '{"hello": true}');
    writeFileSync(join(folder, 'broken.json'), '{not json');
    writeFileSync(join(folder, 'half.json'), JSON.stringify({ version: 1, id: 'p3', title: 'Half', epicKey: null }));
    expect(store.list().map((p) => p.id)).toEqual(['p1', 'p3']);
    expect(() => store.load('p3')).toThrow(/not a project/);
  });

  it('refuses to load a file whose arrows name a missing node or make a loop', () => {
    const store = new JsonProjectStore(() => folder);
    const project = newProject({ id: 'p1', title: 'Checkout', epicKey: null, links, now: AT });
    mkdirSync(folder, { recursive: true });
    const write = (edges: { from: string; to: string }[]) =>
      writeFileSync(join(folder, 'checkout.json'), JSON.stringify({ ...project, edges }));

    write([...project.edges, { from: 'prd', to: 'nowhere' }]);
    expect(() => store.load('p1')).toThrow(/not a project/);
    write([...project.edges, { from: 'maint', to: 'pitch' }]);
    expect(() => store.load('p1')).toThrow(/not a project/);
    write([...project.edges, { from: 'qa', to: 'qa' }]);
    expect(() => store.load('p1')).toThrow(/not a project/);
    write(project.edges);
    expect(store.load('p1')?.project.edges).toEqual(project.edges);
  });

  it('lists a copied file (the same id twice) once, keeping the first by name', () => {
    const store = new JsonProjectStore(() => folder);
    const project = newProject({ id: 'p1', title: 'Checkout', epicKey: null, links, now: AT });
    store.save(project);
    writeFileSync(join(folder, 'checkout_copy.json'), JSON.stringify({ ...project, title: 'Checkout copy' }));

    expect(store.list()).toEqual([{ id: 'p1', title: 'Checkout', epicKey: null, fileName: 'checkout.json' }]);
    expect(store.load('p1')?.fileName).toBe('checkout.json');
  });

  it('deletes a project file', () => {
    const store = new JsonProjectStore(() => folder);
    store.save(newProject({ id: 'p1', title: 'Checkout', epicKey: null, links, now: AT }));
    expect(store.remove('p1')).toBe(true);
    expect(store.remove('p1')).toBe(false);
    expect(readdirSync(folder)).toEqual([]);
  });

  it('refuses to save a project it could not open again, leaving the file as it was', () => {
    const store = new JsonProjectStore(() => folder);
    const project = newProject({ id: 'p1', title: 'Checkout', epicKey: null, links, now: AT });
    store.save(project);
    const before = readFileSync(join(folder, 'checkout.json'), 'utf8');
    const pitch = project.status['pitch']!;
    const bad = { ...project, status: { ...project.status, pitch: { ...pitch, why: 'x'.repeat(3000) } } };
    expect(() => store.save(bad)).toThrow(/did not save/);
    expect(readFileSync(join(folder, 'checkout.json'), 'utf8')).toBe(before);
    expect(readdirSync(folder)).toEqual(['checkout.json']);
  });

  it('writes readable, indented JSON', () => {
    const store = new JsonProjectStore(() => folder);
    store.save(newProject({ id: 'p1', title: 'Checkout', epicKey: null, links, now: AT }));
    expect(readFileSync(join(folder, 'checkout.json'), 'utf8')).toMatch(/^\{\n {2}"version": 1,/);
  });
});

describe('expandHome', () => {
  it('expands ~ only at the start', () => {
    expect(expandHome('~/Documents/Sagelight Planning', '/Users/me')).toBe('/Users/me/Documents/Sagelight Planning');
    expect(expandHome('~', '/Users/me')).toBe('/Users/me');
    expect(expandHome('/tmp/~x', '/Users/me')).toBe('/tmp/~x');
  });
});
