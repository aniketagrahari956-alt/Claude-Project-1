import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EnvironmentSummary, SceneObject } from '@/lib/types';
import { chunksAround, useEditor, type SaveTransport, type Template } from '@/stores/editor';

const env = { id: 'env1', name: 'E', originLat: 0, originLon: 0 } as unknown as EnvironmentSummary;
const tree: Template = { key: 'tree', label: 'Tree', type: 'TREE', defaults: { properties: { height: 8 } } };
const persisted = (id: string): SceneObject => ({
  id,
  type: 'PROP',
  name: id,
  layer: 'default',
  position: [0, 0, 0],
  rotation: [0, 0, 0],
  scale: [1, 1, 1],
  color: null,
  geometry: null,
  properties: {},
  assetId: null,
  visible: true,
  locked: false,
  building: null,
});

const S = () => useEditor.getState();

describe('editor store', () => {
  beforeEach(() => {
    S().init('env1', env, true);
    S().ingest([persisted('p1'), persisted('p2')]);
  });

  it('adds objects with temp ids and tracks them as created', () => {
    const id = S().add(tree, [10, 0, 20]);
    expect(id.startsWith('tmp_')).toBe(true);
    expect(S().objects[id]!.position).toEqual([10, 0, 20]);
    expect(S().created.has(id)).toBe(true);
    expect(S().selected).toEqual([id]);
  });

  it('snaps placement to the grid', () => {
    S().setSnap(5);
    const id = S().add(tree, [12.4, 0, 18.1]);
    expect(S().objects[id]!.position).toEqual([10, 0, 20]);
    S().setSnap(0);
  });

  it('undoes and redoes updates and deletes', () => {
    S().update('p1', { name: 'renamed' });
    expect(S().updated.has('p1')).toBe(true);
    S().remove(['p2']);
    expect(S().objects.p2).toBeUndefined();
    expect(S().deleted.has('p2')).toBe(true);
    S().undo();
    expect(S().objects.p2).toBeDefined();
    expect(S().deleted.has('p2')).toBe(false);
    S().undo();
    expect(S().objects.p1!.name).toBe('p1');
    S().redo();
    expect(S().objects.p1!.name).toBe('renamed');
    expect(S().future.length).toBe(1);
  });

  it('a new edit clears the redo stack', () => {
    S().update('p1', { name: 'a' });
    S().undo();
    S().update('p1', { name: 'b' });
    expect(S().future).toHaveLength(0);
  });

  it('deleting an unsaved object drops it from the create set', () => {
    const id = S().add(tree, [0, 0, 0]);
    S().remove([id]);
    expect(S().created.has(id)).toBe(false);
    expect(S().deleted.has(id)).toBe(false);
    expect(S().buildBatch()).toEqual({ create: [], update: [], delete: [] });
  });

  it('refuses to delete locked objects or objects on locked layers', () => {
    S().update('p1', { locked: true });
    S().remove(['p1']);
    expect(S().objects.p1).toBeDefined();
    S().toggleLayer('default', 'locked');
    S().remove(['p2']);
    expect(S().objects.p2).toBeDefined();
    S().toggleLayer('default', 'locked');
  });

  it('read-only mode blocks deletes', () => {
    S().init('env1', env, false);
    S().ingest([persisted('p1')]);
    S().remove(['p1']);
    expect(S().objects.p1).toBeDefined();
  });

  it('draws roads and zones', () => {
    S().setTool('road');
    S().addDrawPoint({ x: 0, z: 0 });
    S().addDrawPoint({ x: 100, z: 0 });
    const id = S().finishDrawing()!;
    expect(S().objects[id]!.type).toBe('ROAD');
    expect(S().objects[id]!.geometry).toHaveLength(2);
    S().setTool('zone');
    S().addDrawPoint({ x: 0, z: 0 });
    S().addDrawPoint({ x: 10, z: 0 });
    expect(S().finishDrawing()).toBeNull(); // needs 3 points
    S().addDrawPoint({ x: 10, z: 10 });
    const z = S().finishDrawing()!;
    expect(S().objects[z]!.type).toBe('ZONE');
    expect(S().objects[z]!.position).toEqual([20 / 3, 0, 10 / 3]);
  });

  it('records movement paths through the road pen', () => {
    S().startPath('p1');
    S().addDrawPoint({ x: 0, z: 0 });
    S().addDrawPoint({ x: 50, z: 0 });
    S().finishDrawing();
    expect(S().objects.p1!.properties.path).toEqual([{ x: 0, z: 0 }, { x: 50, z: 0 }]);
    expect(Object.values(S().objects).some((o) => o.type === 'ROAD')).toBe(false);
  });

  it('builds a batch and remaps temp ids after save, keeping undo usable', async () => {
    const tmp = S().add(tree, [5, 0, 5]);
    S().update('p1', { name: 'x' });
    S().remove(['p2']);
    const batch = S().buildBatch();
    expect(batch.create).toHaveLength(1);
    expect(batch.create[0]!.tempId).toBe(tmp);
    expect(batch.create[0]!.data).toMatchObject({ type: 'TREE' });
    expect(batch.update).toEqual([{ id: 'p1', data: expect.not.objectContaining({ type: expect.anything() }) }]);
    expect(batch.delete).toEqual(['p2']);
    const transport: SaveTransport = {
      batch: vi.fn(async () => ({
        created: [{ ...S().objects[tmp]!, id: 'real1' }],
        updated: [{ ...S().objects.p1! }],
        deleted: ['p2'],
        idMap: { [tmp]: 'real1' },
      })),
    };
    const r = await S().save(transport);
    expect(r).toEqual({ created: 1, updated: 1, deleted: 1 });
    expect(S().objects[tmp]).toBeUndefined();
    expect(S().objects.real1).toBeDefined();
    expect(S().dirtyCount()).toBe(0);
    // undoing the creation after save now deletes the persisted object
    S().undo(); // delete p2
    S().undo(); // rename p1
    S().undo(); // add tree
    expect(S().objects.real1).toBeUndefined();
    expect(S().deleted.has('real1')).toBe(true);
  });

  it('keeps edits if save fails', async () => {
    S().update('p1', { name: 'x' });
    await expect(S().save({ batch: async () => Promise.reject(new Error('boom')) })).rejects.toThrow('boom');
    expect(S().dirtyCount()).toBe(1);
    expect(S().saving).toBe(false);
  });

  it('does not overwrite local edits when chunks stream in', () => {
    S().update('p1', { name: 'local' });
    S().ingest([{ ...persisted('p1'), name: 'server' }], '0,0');
    expect(S().objects.p1!.name).toBe('local');
    expect(S().loadedChunks.has('0,0')).toBe(true);
  });

  it('duplicates with an offset', () => {
    const [d] = S().duplicate(['p1']);
    expect(S().objects[d!]!.position).toEqual([5, 0, 5]);
    expect(S().created.has(d!)).toBe(true);
  });

  it('lists chunks around a point', () => {
    expect(chunksAround(0, 0, 400)).toHaveLength(9);
    expect(chunksAround(0, 0, 400)).toContain('-1,-1');
  });
});

describe('chunk eviction', () => {
  it('evicts far chunks but keeps unsaved and selected objects', () => {
    const at = (id: string, x: number): SceneObject => ({ ...persisted(id), position: [x, 0, 0] });
    S().init('env1', env, true);
    S().ingest([at('near', 10), at('far1', 5000), at('far2', 5010), at('farSel', 5020)], '0,0');
    S().ingest([], '12,0');
    S().update('far2', { name: 'edited' });
    S().select('farSel');
    const removed = S().evictChunks(new Set(['0,0']));
    expect(removed).toBe(1);
    expect(Object.keys(S().objects).sort()).toEqual(['far2', 'farSel', 'near']);
    expect(S().loadedChunks.has('12,0')).toBe(false);
    expect(S().loadedChunks.has('0,0')).toBe(true);
  });
});
