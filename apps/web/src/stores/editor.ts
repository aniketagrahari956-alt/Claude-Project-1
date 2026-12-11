'use client';
/**
 * Editor state: scene graph, selection, tools, undo/redo history, dirty
 * tracking and transactional batch save. Kept framework-agnostic enough to be
 * unit-tested without a WebGL context.
 */
import type { ObjectType } from '@dt/shared';
import { create } from 'zustand';
import { CHUNK_SIZE, chunkKey } from '@/lib/geometry';
import type { EnvironmentSummary, SceneObject, Vec3 } from '@/lib/types';

export type Tool = 'select' | 'translate' | 'rotate' | 'scale' | 'place' | 'road' | 'zone' | 'measure';

export interface Template {
  key: string;
  label: string;
  type: ObjectType;
  defaults: Partial<SceneObject>;
}

type Snapshot = Record<string, SceneObject | null>;
interface HistoryEntry {
  label: string;
  before: Snapshot;
  after: Snapshot;
}

export interface SaveTransport {
  batch(envId: string, body: unknown): Promise<{ created: SceneObject[]; updated: SceneObject[]; deleted: string[]; idMap: Record<string, string> }>;
}

export interface EditorState {
  envId: string | null;
  environment: EnvironmentSummary | null;
  canEdit: boolean;
  objects: Record<string, SceneObject>;
  /** ids created locally and not yet saved */
  created: Set<string>;
  updated: Set<string>;
  deleted: Set<string>;
  selected: string[];
  tool: Tool;
  template: Template | null;
  drawPoints: { x: number; z: number }[];
  /** when set, the road pen records a movement path for this object instead of creating a road */
  pathTarget: string | null;
  measure: { x: number; z: number }[];
  snap: number;
  past: HistoryEntry[];
  future: HistoryEntry[];
  hiddenLayers: Set<string>;
  lockedLayers: Set<string>;
  activeLayer: string;
  view: { grid: boolean; shadows: boolean; sensors: boolean; labels: boolean; buildingsLod: boolean };
  loadedChunks: Set<string>;
  chunkMode: boolean;
  saving: boolean;

  init(envId: string, env: EnvironmentSummary, canEdit: boolean): void;
  setEnvironment(env: EnvironmentSummary): void;
  ingest(objs: SceneObject[], chunk?: string): void;
  setChunkMode(on: boolean): void;
  /** Drops loaded chunks not in `keep` (never unsaved or selected objects). */
  evictChunks(keep: Set<string>): number;
  setTool(t: Tool): void;
  setTemplate(t: Template | null): void;
  select(id: string | null, additive?: boolean): void;
  selectMany(ids: string[]): void;
  add(template: Template, position: Vec3, extra?: Partial<SceneObject>): string;
  update(id: string, patch: Partial<SceneObject>, label?: string): void;
  updateMany(patches: Record<string, Partial<SceneObject>>, label: string): void;
  remove(ids: string[]): void;
  duplicate(ids: string[]): string[];
  undo(): void;
  redo(): void;
  addDrawPoint(p: { x: number; z: number }): void;
  finishDrawing(): string | null;
  cancelDrawing(): void;
  startPath(id: string): void;
  addMeasurePoint(p: { x: number; z: number }): void;
  toggleLayer(layer: string, kind: 'hidden' | 'locked'): void;
  setActiveLayer(layer: string): void;
  setView(v: Partial<EditorState['view']>): void;
  setSnap(s: number): void;
  dirtyCount(): number;
  buildBatch(): { create: { tempId: string; data: object }[]; update: { id: string; data: object }[]; delete: string[] };
  save(transport: SaveTransport): Promise<{ created: number; updated: number; deleted: number }>;
  isEditable(id: string): boolean;
}

let tempCounter = 0;
export const newTempId = () => `tmp_${Date.now().toString(36)}_${(tempCounter++).toString(36)}`;
const clone = (o: SceneObject): SceneObject => structuredClone(o);

function toPayload(o: SceneObject, create: boolean) {
  const data: Record<string, unknown> = {
    name: o.name,
    layer: o.layer,
    position: o.position,
    rotation: o.rotation,
    scale: o.scale,
    color: o.color,
    geometry: o.geometry,
    properties: o.properties,
    assetId: o.assetId,
    visible: o.visible,
    locked: o.locked,
  };
  if (create) data.type = o.type;
  if (o.type === 'BUILDING' && o.building) {
    data.building = {
      floors: o.building.floors,
      height: o.building.height,
      footprint: o.building.footprint ?? undefined,
      usage: o.building.usage,
      yearBuilt: o.building.yearBuilt ?? undefined,
      occupancyCapacity: o.building.occupancyCapacity ?? undefined,
    };
  }
  return data;
}

const MAX_HISTORY = 200;

export const useEditor = create<EditorState>((set, get) => {
  /** Applies a change and records it as one undoable history entry. */
  function commit(label: string, mutate: (objs: Record<string, SceneObject>) => Snapshot) {
    const s = get();
    const objs = { ...s.objects };
    const before: Snapshot = {};
    const after = mutate(objs);
    for (const id of Object.keys(after)) before[id] = s.objects[id] ? clone(s.objects[id]!) : null;
    const created = new Set(s.created);
    const updated = new Set(s.updated);
    const deleted = new Set(s.deleted);
    for (const [id, val] of Object.entries(after)) track(id, val, created, updated, deleted);
    set({
      objects: objs,
      created,
      updated,
      deleted,
      past: [...s.past.slice(-MAX_HISTORY + 1), { label, before, after: Object.fromEntries(Object.entries(after).map(([k, v]) => [k, v ? clone(v) : null])) }],
      future: [],
    });
  }

  function track(id: string, val: SceneObject | null, created: Set<string>, updated: Set<string>, deleted: Set<string>) {
    const isTemp = id.startsWith('tmp_');
    if (val === null) {
      if (isTemp) created.delete(id);
      else {
        deleted.add(id);
        updated.delete(id);
      }
    } else if (isTemp) created.add(id);
    else {
      deleted.delete(id);
      updated.add(id);
    }
  }

  function applySnapshot(snap: Snapshot) {
    const s = get();
    const objs = { ...s.objects };
    const created = new Set(s.created);
    const updated = new Set(s.updated);
    const deleted = new Set(s.deleted);
    for (const [id, val] of Object.entries(snap)) {
      if (val) objs[id] = clone(val);
      else delete objs[id];
      track(id, val, created, updated, deleted);
    }
    // select what the undo/redo touched so the user sees the change
    const touched = Object.keys(snap).filter((id) => objs[id]);
    set({ objects: objs, created, updated, deleted, selected: touched.length ? touched : s.selected.filter((id) => objs[id]) });
  }

  return {
    envId: null,
    environment: null,
    canEdit: false,
    objects: {},
    created: new Set(),
    updated: new Set(),
    deleted: new Set(),
    selected: [],
    tool: 'select',
    template: null,
    drawPoints: [],
    pathTarget: null,
    measure: [],
    snap: 0,
    past: [],
    future: [],
    hiddenLayers: new Set(),
    lockedLayers: new Set(),
    activeLayer: 'default',
    view: { grid: true, shadows: true, sensors: true, labels: false, buildingsLod: true },
    loadedChunks: new Set(),
    chunkMode: false,
    saving: false,

    init(envId, env, canEdit) {
      set({
        envId,
        environment: env,
        canEdit,
        objects: {},
        created: new Set(),
        updated: new Set(),
        deleted: new Set(),
        selected: [],
        tool: 'select',
        template: null,
        drawPoints: [],
        pathTarget: null,
        measure: [],
        past: [],
        future: [],
        loadedChunks: new Set(),
        chunkMode: false,
      });
    },
    setEnvironment(env) {
      set({ environment: env });
    },
    ingest(objs, chunk) {
      const s = get();
      const next = { ...s.objects };
      for (const o of objs) {
        // never clobber local unsaved edits or deletions
        if (s.updated.has(o.id) || s.deleted.has(o.id)) continue;
        next[o.id] = o;
      }
      const loaded = new Set(s.loadedChunks);
      if (chunk) loaded.add(chunk);
      set({ objects: next, loadedChunks: loaded });
    },
    setChunkMode(on) {
      set({ chunkMode: on });
    },
    evictChunks(keep) {
      const s = get();
      const drop = [...s.loadedChunks].filter((k) => !keep.has(k));
      if (!drop.length) return 0;
      const dropSet = new Set(drop);
      const sel = new Set(s.selected);
      const objs: Record<string, SceneObject> = {};
      let removed = 0;
      for (const [id, o] of Object.entries(s.objects)) {
        const pinned = sel.has(id) || s.created.has(id) || s.updated.has(id);
        if (!pinned && dropSet.has(chunkKey(o.position[0], o.position[2]))) removed++;
        else objs[id] = o;
      }
      const loaded = new Set(s.loadedChunks);
      drop.forEach((k) => loaded.delete(k));
      set({ objects: objs, loadedChunks: loaded });
      return removed;
    },
    setTool(tool) {
      set({ tool, pathTarget: tool === 'road' ? get().pathTarget : null, drawPoints: tool === 'road' || tool === 'zone' ? get().drawPoints : [], measure: tool === 'measure' ? get().measure : [], template: tool === 'place' ? get().template : null });
    },
    setTemplate(template) {
      set({ template, tool: template ? 'place' : 'select' });
    },
    select(id, additive = false) {
      if (id === null) return set({ selected: [] });
      const sel = get().selected;
      if (additive) set({ selected: sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id] });
      else set({ selected: [id] });
    },
    selectMany(ids) {
      set({ selected: ids });
    },
    isEditable(id) {
      const s = get();
      const o = s.objects[id];
      return !!o && s.canEdit && !o.locked && !s.lockedLayers.has(o.layer);
    },
    add(template, position, extra = {}) {
      const id = newTempId();
      const snapV = get().snap;
      const p: Vec3 = snapV ? [Math.round(position[0] / snapV) * snapV, position[1], Math.round(position[2] / snapV) * snapV] : position;
      const obj: SceneObject = {
        id,
        type: template.type,
        name: template.label,
        layer: get().activeLayer,
        position: p,
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        color: null,
        geometry: null,
        properties: {},
        assetId: null,
        visible: true,
        locked: false,
        building: null,
        ...structuredClone(template.defaults),
        ...extra,
      };
      commit(`Add ${obj.name}`, (objs) => {
        objs[id] = obj;
        return { [id]: obj };
      });
      set({ selected: [id] });
      return id;
    },
    update(id, patch, label = 'Edit') {
      const cur = get().objects[id];
      if (!cur) return;
      commit(label, (objs) => {
        const next = { ...cur, ...structuredClone(patch) } as SceneObject;
        if (patch.building && cur.building) next.building = { ...cur.building, ...patch.building };
        objs[id] = next;
        return { [id]: next };
      });
    },
    updateMany(patches, label) {
      const s = get();
      commit(label, (objs) => {
        const out: Snapshot = {};
        for (const [id, patch] of Object.entries(patches)) {
          const cur = s.objects[id];
          if (!cur) continue;
          const next = { ...cur, ...structuredClone(patch) } as SceneObject;
          objs[id] = next;
          out[id] = next;
        }
        return out;
      });
    },
    remove(ids) {
      const s = get();
      const valid = ids.filter((id) => s.objects[id] && s.isEditable(id));
      if (!valid.length) return;
      commit(valid.length === 1 ? `Delete ${s.objects[valid[0]!]!.name}` : `Delete ${valid.length} objects`, (objs) => {
        const out: Snapshot = {};
        for (const id of valid) {
          delete objs[id];
          out[id] = null;
        }
        return out;
      });
      set({ selected: get().selected.filter((id) => !valid.includes(id)) });
    },
    duplicate(ids) {
      const s = get();
      const newIds: string[] = [];
      commit(`Duplicate ${ids.length}`, (objs) => {
        const out: Snapshot = {};
        for (const id of ids) {
          const src = s.objects[id];
          if (!src) continue;
          const nid = newTempId();
          const copy = clone(src);
          copy.id = nid;
          copy.name = `${src.name} copy`;
          copy.locked = false;
          copy.position = [src.position[0] + 5, src.position[1], src.position[2] + 5];
          if (copy.geometry) copy.geometry = copy.geometry.map((p) => ({ x: p.x + 5, z: p.z + 5 }));
          objs[nid] = copy;
          out[nid] = copy;
          newIds.push(nid);
        }
        return out;
      });
      set({ selected: newIds });
      return newIds;
    },
    undo() {
      const s = get();
      const e = s.past[s.past.length - 1];
      if (!e) return;
      applySnapshot(e.before);
      set({ past: s.past.slice(0, -1), future: [...s.future, e] });
    },
    redo() {
      const s = get();
      const e = s.future[s.future.length - 1];
      if (!e) return;
      applySnapshot(e.after);
      set({ future: s.future.slice(0, -1), past: [...s.past, e] });
    },
    addDrawPoint(p) {
      const snapV = get().snap;
      const q = snapV ? { x: Math.round(p.x / snapV) * snapV, z: Math.round(p.z / snapV) * snapV } : p;
      set({ drawPoints: [...get().drawPoints, q] });
    },
    finishDrawing() {
      const s = get();
      const pts = s.drawPoints;
      if (s.tool === 'road' && s.pathTarget && pts.length >= 2) {
        const target = s.objects[s.pathTarget];
        if (target) s.update(target.id, { properties: { ...target.properties, path: pts } }, `Set path of ${target.name}`);
        set({ drawPoints: [], pathTarget: null, tool: 'select', selected: target ? [target.id] : [] });
        return target?.id ?? null;
      }
      if (s.tool === 'road' && pts.length >= 2) {
        const mid = pts[Math.floor(pts.length / 2)]!;
        const id = s.add(
          { key: 'road', label: 'Road', type: 'ROAD', defaults: { properties: { lanes: 2, speedLimitKmh: 50, oneWay: false, roadClass: 'residential' } } },
          [mid.x, 0, mid.z],
          { geometry: pts },
        );
        set({ drawPoints: [] });
        return id;
      }
      if (s.tool === 'zone' && pts.length >= 3) {
        const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length;
        const cz = pts.reduce((a, p) => a + p.z, 0) / pts.length;
        const id = s.add({ key: 'zone', label: 'Zone', type: 'ZONE', defaults: { color: '#2ee6d6', properties: { walkable: true, landuse: 'plaza' } } }, [cx, 0, cz], { geometry: pts });
        set({ drawPoints: [] });
        return id;
      }
      return null;
    },
    cancelDrawing() {
      set({ drawPoints: [], measure: [], pathTarget: null });
    },
    startPath(id) {
      set({ tool: 'road', pathTarget: id, drawPoints: [] });
    },
    addMeasurePoint(p) {
      const m = get().measure;
      set({ measure: m.length >= 2 ? [p] : [...m, p] });
    },
    toggleLayer(layer, kind) {
      const key = kind === 'hidden' ? 'hiddenLayers' : 'lockedLayers';
      const next = new Set(get()[key]);
      if (next.has(layer)) next.delete(layer);
      else next.add(layer);
      set({ [key]: next } as Partial<EditorState>);
      if (kind === 'hidden') set({ selected: get().selected.filter((id) => !next.has(get().objects[id]?.layer ?? '')) });
    },
    setActiveLayer(activeLayer) {
      set({ activeLayer });
    },
    setView(v) {
      set({ view: { ...get().view, ...v } });
    },
    setSnap(snap) {
      set({ snap });
    },
    dirtyCount() {
      const s = get();
      return s.created.size + s.updated.size + s.deleted.size;
    },
    buildBatch() {
      const s = get();
      return {
        create: [...s.created].filter((id) => s.objects[id]).map((id) => ({ tempId: id, data: toPayload(s.objects[id]!, true) })),
        update: [...s.updated].filter((id) => s.objects[id]).map((id) => ({ id, data: toPayload(s.objects[id]!, false) })),
        delete: [...s.deleted],
      };
    },
    async save(transport) {
      const s = get();
      if (!s.envId || s.saving) return { created: 0, updated: 0, deleted: 0 };
      const batch = s.buildBatch();
      set({ saving: true });
      try {
        const res = await transport.batch(s.envId, batch);
        const cur = get();
        const objs = { ...cur.objects };
        const remap = (id: string) => res.idMap[id] ?? id;
        for (const tmp of Object.keys(res.idMap)) delete objs[tmp];
        for (const o of [...res.created, ...res.updated]) objs[o.id] = o;
        // rewrite temp ids in history so undo after save targets the persisted objects
        const fix = (snap: Snapshot): Snapshot => Object.fromEntries(Object.entries(snap).map(([k, v]) => [remap(k), v ? { ...v, id: remap(v.id) } : null]));
        set({
          objects: objs,
          created: new Set(),
          updated: new Set(),
          deleted: new Set(),
          selected: cur.selected.map(remap),
          past: cur.past.map((e) => ({ ...e, before: fix(e.before), after: fix(e.after) })),
          future: cur.future.map((e) => ({ ...e, before: fix(e.before), after: fix(e.after) })),
        });
        return { created: res.created.length, updated: res.updated.length, deleted: res.deleted.length };
      } finally {
        set({ saving: false });
      }
    },
  };
});

/** Chunk keys within `radius` metres of (x, z). */
export function chunksAround(x: number, z: number, radius: number): string[] {
  const keys: string[] = [];
  const r = Math.ceil(radius / CHUNK_SIZE);
  const cx = Math.floor(x / CHUNK_SIZE);
  const cz = Math.floor(z / CHUNK_SIZE);
  for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) keys.push(`${cx + i},${cz + j}`);
  return keys;
}
