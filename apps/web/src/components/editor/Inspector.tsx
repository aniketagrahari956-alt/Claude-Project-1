'use client';
import { createProjection, polygonArea } from '@dt/shared';
import { Crosshair, Footprints, Lock, Trash2, Unlock } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { errorMessage, patch as apiPatch } from '@/lib/api';
import { rectFootprint, USAGE_COLORS } from '@/lib/geometry';
import type { EnvironmentSummary, SceneObject } from '@/lib/types';
import { Button, Input, NumberInput, Select, toast } from '@/components/ui';
import { useEditor } from '@/stores/editor';
import { focusOn } from './focus';

const DEG = 180 / Math.PI;

function Section({ title, children, right }: { title: string; children: ReactNode; right?: ReactNode }) {
  return (
    <section className="border-b border-ink-700 px-3 py-3">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="label">{title}</h3>
        {right}
      </div>
      <div className="space-y-2">{children}</div>
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[84px_1fr] items-center gap-2">
      <span className="text-[11px] text-fog-400">{label}</span>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function Vec({ value, onCommit, step = 0.5, disabled, labels = ['X', 'Y', 'Z'] }: { value: number[]; onCommit: (v: [number, number, number]) => void; step?: number; disabled?: boolean; labels?: string[] }) {
  return (
    <div className="grid grid-cols-3 gap-1">
      {[0, 1, 2].map((i) => (
        <NumberInput
          key={i}
          aria-label={labels[i]}
          value={value[i] ?? 0}
          step={step}
          disabled={disabled}
          onCommit={(v) => {
            const next = [...value] as [number, number, number];
            next[i] = v;
            onCommit(next);
          }}
        />
      ))}
    </div>
  );
}

export function Inspector({ lat, lon }: { lat: number; lon: number }) {
  const selected = useEditor((s) => s.selected);
  const objects = useEditor((s) => s.objects);
  const objs = selected.map((id) => objects[id]).filter(Boolean) as SceneObject[];
  return (
    <aside className="flex w-72 shrink-0 flex-col overflow-y-auto border-l border-ink-700 bg-ink-900/95" data-testid="inspector">
      {objs.length === 0 && <EnvironmentPanel />}
      {objs.length === 1 && <ObjectPanel o={objs[0]!} lat={lat} lon={lon} />}
      {objs.length > 1 && <MultiPanel objs={objs} />}
    </aside>
  );
}

function MultiPanel({ objs }: { objs: SceneObject[] }) {
  const { remove, updateMany, canEdit, selectMany } = useEditor();
  const [layer, setLayer] = useState('');
  return (
    <Section title={`${objs.length} objects selected`}>
      <p className="text-xs text-fog-400">{[...new Set(objs.map((o) => o.type.toLowerCase()))].join(', ')}</p>
      {canEdit && (
        <>
          <Row label="Move to layer">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (layer.trim()) updateMany(Object.fromEntries(objs.map((o) => [o.id, { layer: layer.trim() }])), `Move ${objs.length} to ${layer}`);
              }}
            >
              <Input value={layer} onChange={(e) => setLayer(e.target.value)} placeholder="layer name ↵" className="h-7 text-xs" />
            </form>
          </Row>
          <div className="flex gap-2">
            <Button size="sm" onClick={() => updateMany(Object.fromEntries(objs.map((o) => [o.id, { locked: true }])), 'Lock')}>
              Lock all
            </Button>
            <Button size="sm" onClick={() => updateMany(Object.fromEntries(objs.map((o) => [o.id, { locked: false }])), 'Unlock')}>
              Unlock all
            </Button>
            <Button size="sm" variant="danger" onClick={() => remove(objs.map((o) => o.id))}>
              Delete
            </Button>
          </div>
        </>
      )}
      <Button size="sm" variant="ghost" onClick={() => selectMany([])}>
        Clear selection
      </Button>
    </Section>
  );
}

function ObjectPanel({ o, lat, lon }: { o: SceneObject; lat: number; lon: number }) {
  const s = useEditor();
  const editable = s.isEditable(o.id);
  const ro = !editable;
  const up = (patch: Partial<SceneObject>, label?: string) => s.update(o.id, patch, label ?? `Edit ${o.name}`);
  const prop = (k: string, v: unknown) => up({ properties: { ...o.properties, [k]: v } });
  const geo = useMemo(() => createProjection({ lat, lon }).toGeo({ x: o.position[0], z: o.position[2] }), [lat, lon, o.position]);
  const isPoly = o.type === 'ROAD' || o.type === 'ZONE';

  return (
    <>
      <Section
        title={o.type.toLowerCase()}
        right={
          <div className="flex items-center gap-1">
            <button type="button" title="Focus camera (F)" className="p-1 text-fog-400 hover:text-fog-100" onClick={() => focusOn(o.position[0], o.position[2], Math.max(20, (o.building?.height ?? 10) * 1.5))}>
              <Crosshair className="h-3.5 w-3.5" />
            </button>
            {s.canEdit && (
              <button type="button" title={o.locked ? 'Unlock' : 'Lock'} className="p-1 text-fog-400 hover:text-fog-100" onClick={() => s.update(o.id, { locked: !o.locked }, o.locked ? 'Unlock' : 'Lock')}>
                {o.locked ? <Lock className="h-3.5 w-3.5 text-amber" /> : <Unlock className="h-3.5 w-3.5" />}
              </button>
            )}
            {editable && (
              <button type="button" title="Delete" className="p-1 text-fog-400 hover:text-rose" onClick={() => s.remove([o.id])}>
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        }
      >
        <Row label="Name">
          <Input key={o.id + o.name} defaultValue={o.name} disabled={ro} className="h-7 text-xs" data-testid="inspector-name" onBlur={(e) => e.target.value.trim() && e.target.value !== o.name && up({ name: e.target.value.trim().slice(0, 120) }, 'Rename')} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); }} />
        </Row>
        <Row label="Layer">
          <Input key={o.id + o.layer} defaultValue={o.layer} disabled={ro} className="h-7 text-xs" onBlur={(e) => e.target.value.trim() && e.target.value !== o.layer && up({ layer: e.target.value.trim().slice(0, 60) })} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); }} />
        </Row>
        <Row label="Colour">
          <div className="flex items-center gap-2">
            <input type="color" disabled={ro} value={o.color ?? (o.type === 'BUILDING' ? (USAGE_COLORS[o.building?.usage ?? 'mixed'] ?? '#9fb0c2') : '#8a96a3')} onChange={(e) => up({ color: e.target.value }, 'Colour')} className="h-7 w-10 cursor-pointer rounded border border-ink-600 bg-transparent" />
            {o.color && !ro && (
              <button type="button" className="text-[11px] text-fog-400 hover:text-fog-100" onClick={() => up({ color: null }, 'Reset colour')}>
                reset
              </button>
            )}
          </div>
        </Row>
        <Row label="Visible">
          <input type="checkbox" checked={o.visible} disabled={ro} onChange={(e) => up({ visible: e.target.checked })} />
        </Row>
        {o.id.startsWith('tmp_') && <p className="text-[11px] text-amber">Not saved yet.</p>}
      </Section>

      <Section title="Transform">
        <Row label="Position m">
          <Vec
            value={o.position}
            disabled={ro}
            onCommit={(p) => {
              if (isPoly) {
                const dx = p[0] - o.position[0];
                const dz = p[2] - o.position[2];
                up({ position: p, geometry: (o.geometry ?? []).map((q) => ({ x: q.x + dx, z: q.z + dz })) }, 'Move');
              } else up({ position: p }, 'Move');
            }}
          />
        </Row>
        {!isPoly && (
          <>
            <Row label="Rotation °">
              <Vec value={o.rotation.map((r) => +(r * DEG).toFixed(2))} step={5} disabled={ro} onCommit={(r) => up({ rotation: r.map((d) => d / DEG) as [number, number, number] }, 'Rotate')} />
            </Row>
            <Row label="Scale">
              <Vec value={o.scale} step={0.1} disabled={ro} onCommit={(sc) => up({ scale: sc.map((v) => Math.max(0.01, v)) as [number, number, number] }, 'Scale')} />
            </Row>
          </>
        )}
        <Row label="Geo">
          <span className="readout text-[11px] text-fog-300">
            {geo.lat.toFixed(6)}, {geo.lon.toFixed(6)}
          </span>
        </Row>
      </Section>

      {o.type === 'BUILDING' && o.building && <BuildingSection o={o} ro={ro} />}
      {o.type === 'ROAD' && (
        <Section title="Road">
          <Row label="Lanes">
            <NumberInput value={Number(o.properties.lanes ?? 2)} min={1} max={8} disabled={ro} onCommit={(v) => prop('lanes', Math.round(v))} />
          </Row>
          <Row label="Speed km/h">
            <NumberInput value={Number(o.properties.speedLimitKmh ?? 50)} min={5} max={140} step={5} disabled={ro} onCommit={(v) => prop('speedLimitKmh', v)} />
          </Row>
          <Row label="One-way">
            <input type="checkbox" checked={o.properties.oneWay === true} disabled={ro} onChange={(e) => prop('oneWay', e.target.checked)} />
          </Row>
          <Row label="Class">
            <Select value={String(o.properties.roadClass ?? 'residential')} disabled={ro} onChange={(e) => prop('roadClass', e.target.value)} className="h-7 text-xs">
              {['motorway', 'primary', 'secondary', 'tertiary', 'residential', 'service'].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </Select>
          </Row>
          <Row label="Length">
            <span className="readout text-xs text-fog-300">{polylineLength(o.geometry ?? []).toFixed(1)} m · {(o.geometry ?? []).length} pts</span>
          </Row>
          <p className="text-[11px] text-fog-500">Roads sharing an endpoint, or crossing within 3 m, are joined into junctions by the traffic simulation.</p>
        </Section>
      )}
      {o.type === 'ZONE' && (
        <Section title="Zone">
          <Row label="Land use">
            <Select value={String(o.properties.landuse ?? 'plaza')} disabled={ro} onChange={(e) => prop('landuse', e.target.value)} className="h-7 text-xs">
              {['plaza', 'park', 'campus', 'parking', 'industrial', 'residential', 'commercial', 'restricted'].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </Select>
          </Row>
          <Row label="Walkable">
            <input type="checkbox" checked={o.properties.walkable !== false} disabled={ro} onChange={(e) => prop('walkable', e.target.checked)} />
          </Row>
          <Row label="Area">
            <span className="readout text-xs text-fog-300">{polygonArea(o.geometry ?? []).toFixed(0)} m²</span>
          </Row>
          <p className="text-[11px] text-fog-500">Walkable zones are where the pedestrian simulation spawns and routes people.</p>
        </Section>
      )}
      {o.type === 'TREE' && (
        <Section title="Tree">
          <Row label="Species">
            <Select value={String(o.properties.species ?? 'broadleaf')} disabled={ro} onChange={(e) => prop('species', e.target.value)} className="h-7 text-xs">
              <option>broadleaf</option>
              <option>conifer</option>
            </Select>
          </Row>
          <Row label="Height m">
            <NumberInput value={Number(o.properties.height ?? 8)} min={1} max={80} disabled={ro} onCommit={(v) => prop('height', v)} />
          </Row>
        </Section>
      )}
      {o.type === 'MARKER' && (
        <Section title="Marker">
          <Row label="Note">
            <Input key={o.id} defaultValue={String(o.properties.note ?? '')} disabled={ro} className="h-7 text-xs" onBlur={(e) => prop('note', e.target.value.slice(0, 500))} onKeyDown={(e) => e.stopPropagation()} />
          </Row>
        </Section>
      )}
      {(o.type === 'PROP' || o.type === 'MODEL') && (
        <Section title="Movement">
          <p className="text-[11px] text-fog-400">Objects with a waypoint path move along it during simulations (e.g. shuttles, service vehicles, cranes).</p>
          <Row label="Speed m/s">
            <NumberInput value={Number(o.properties.speed ?? 5)} min={0.1} max={100} step={0.5} disabled={ro} onCommit={(v) => prop('speed', v)} />
          </Row>
          <Row label="Mode">
            <Select value={String(o.properties.pathMode ?? 'pingpong')} disabled={ro} onChange={(e) => prop('pathMode', e.target.value)} className="h-7 text-xs">
              <option value="pingpong">back and forth</option>
              <option value="loop">loop</option>
            </Select>
          </Row>
          <Row label="Path">
            <div className="flex items-center gap-2">
              <span className="readout text-xs text-fog-300">{Array.isArray(o.properties.path) ? `${(o.properties.path as unknown[]).length} pts` : 'none'}</span>
              {!ro && (
                <Button size="sm" variant="subtle" onClick={() => s.startPath(o.id)}>
                  <Footprints className="h-3 w-3" /> Draw
                </Button>
              )}
              {!ro && Array.isArray(o.properties.path) && (
                <button type="button" className="text-[11px] text-fog-400 hover:text-rose" onClick={() => { const { path: _p, ...rest } = o.properties; void _p; up({ properties: rest }, 'Clear path'); }}>
                  clear
                </button>
              )}
            </div>
          </Row>
        </Section>
      )}
      <PropertiesSection o={o} ro={ro} />
    </>
  );
}

function polylineLength(pts: { x: number; z: number }[]) {
  let d = 0;
  for (let i = 1; i < pts.length; i++) d += Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.z - pts[i - 1]!.z);
  return d;
}

function BuildingSection({ o, ro }: { o: SceneObject; ro: boolean }) {
  const s = useEditor();
  const b = o.building!;
  const fp = b.footprint ?? [];
  const area = fp.length >= 3 ? polygonArea(fp) * o.scale[0] * o.scale[2] : 400;
  const isRect = fp.length === 4;
  const w = isRect ? Math.abs(fp[1]!.x - fp[0]!.x) : 0;
  const d = isRect ? Math.abs(fp[2]!.z - fp[1]!.z) : 0;
  const upB = (patch: Partial<typeof b>, label = 'Edit building') => s.update(o.id, { building: { ...b, ...patch } }, label);
  return (
    <Section title="Building">
      <Row label="Usage">
        <Select value={b.usage} disabled={ro} onChange={(e) => upB({ usage: e.target.value })} className="h-7 text-xs">
          {['residential', 'apartments', 'commercial', 'retail', 'office', 'industrial', 'education', 'university', 'hospital', 'mixed'].map((u) => (
            <option key={u}>{u}</option>
          ))}
        </Select>
      </Row>
      <Row label="Floors">
        <NumberInput value={b.floors} min={1} max={200} disabled={ro} onCommit={(v) => upB({ floors: Math.round(v), height: +(Math.round(v) * (b.height / Math.max(1, b.floors))).toFixed(2) }, 'Floors')} />
      </Row>
      <Row label="Height m">
        <NumberInput value={b.height} min={1} max={1000} step={0.5} disabled={ro} onCommit={(v) => upB({ height: v }, 'Height')} />
      </Row>
      {isRect && (
        <Row label="Footprint m">
          <div className="grid grid-cols-2 gap-1">
            <NumberInput aria-label="Width" value={w} min={1} max={2000} disabled={ro} onCommit={(v) => upB({ footprint: rectFootprint(v, d) }, 'Footprint')} />
            <NumberInput aria-label="Depth" value={d} min={1} max={2000} disabled={ro} onCommit={(v) => upB({ footprint: rectFootprint(w, v) }, 'Footprint')} />
          </div>
        </Row>
      )}
      <Row label="Year built">
        <NumberInput value={b.yearBuilt ?? 0} min={0} max={2100} disabled={ro} onCommit={(v) => upB({ yearBuilt: v > 0 ? Math.round(v) : null })} />
      </Row>
      <Row label="Capacity">
        <NumberInput value={b.occupancyCapacity ?? 0} min={0} max={1_000_000} disabled={ro} onCommit={(v) => upB({ occupancyCapacity: v > 0 ? Math.round(v) : null })} />
      </Row>
      <Row label="Floor area">
        <span className="readout text-xs text-fog-300">{Math.round(area * b.floors).toLocaleString()} m² gross</span>
      </Row>
    </Section>
  );
}

const RESERVED = new Set(['path', 'lanes', 'speedLimitKmh', 'oneWay', 'roadClass', 'walkable', 'landuse', 'species', 'height', 'note', 'speed', 'pathMode', 'kind']);

/** Free-form attributes (e.g. imported GIS tags), editable as key/value pairs. */
function PropertiesSection({ o, ro }: { o: SceneObject; ro: boolean }) {
  const s = useEditor();
  const entries = Object.entries(o.properties).filter(([k]) => !RESERVED.has(k));
  const [k, setK] = useState('');
  const [v, setV] = useState('');
  return (
    <Section title="Attributes">
      {entries.length === 0 && <p className="text-[11px] text-fog-500">No custom attributes.</p>}
      {entries.slice(0, 60).map(([key, val]) => (
        <div key={key} className="flex items-center gap-2 text-[11px]">
          <span className="w-24 truncate text-fog-400" title={key}>
            {key}
          </span>
          <span className="readout flex-1 truncate text-fog-200" title={JSON.stringify(val)}>
            {typeof val === 'object' ? JSON.stringify(val) : String(val)}
          </span>
          {!ro && (
            <button
              type="button"
              aria-label={`Remove ${key}`}
              className="text-fog-500 hover:text-rose"
              onClick={() => {
                const next = { ...o.properties };
                delete next[key];
                s.update(o.id, { properties: next }, 'Remove attribute');
              }}
            >
              ×
            </button>
          )}
        </div>
      ))}
      {!ro && (
        <form
          className="flex gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            const key = k.trim().slice(0, 60);
            if (!key || RESERVED.has(key)) return;
            const num = Number(v);
            s.update(o.id, { properties: { ...o.properties, [key]: v.trim() !== '' && Number.isFinite(num) ? num : v.slice(0, 500) } }, 'Set attribute');
            setK('');
            setV('');
          }}
        >
          <Input value={k} onChange={(e) => setK(e.target.value)} onKeyDown={(e) => e.stopPropagation()} placeholder="key" className="h-7 text-xs" />
          <Input value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.stopPropagation()} placeholder="value ↵" className="h-7 text-xs" />
          <button type="submit" className="hidden" />
        </form>
      )}
    </Section>
  );
}

function EnvironmentPanel() {
  const env = useEditor((s) => s.environment);
  const canEdit = useEditor((s) => s.canEdit);
  const setEnvironment = useEditor((s) => s.setEnvironment);
  const [saving, setSaving] = useState(false);
  if (!env) return null;
  const savePatch = async (patch: Partial<Pick<EnvironmentSummary, 'terrain' | 'lighting'>>) => {
    const prev = env;
    setEnvironment({ ...env, ...patch });
    if (!canEdit) return; // viewers can preview lighting locally
    setSaving(true);
    try {
      const r = await apiPatch<{ environment: EnvironmentSummary }>(`/environments/${env.id}`, patch);
      setEnvironment({ ...env, ...r.environment });
    } catch (e) {
      setEnvironment(prev);
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };
  const L = env.lighting;
  const T = env.terrain;
  const hh = Math.floor(L.timeOfDay);
  const mm = Math.round((L.timeOfDay - hh) * 60);
  return (
    <>
      <Section title="Environment" right={saving ? <span className="text-[10px] text-fog-400">saving…</span> : null}>
        <p className="text-[11px] text-fog-400">Nothing selected. Click an object, or pick a template from the library and click the terrain to place it.</p>
        <Row label="Origin">
          <span className="readout text-[11px] text-fog-300">
            {env.originLat.toFixed(5)}, {env.originLon.toFixed(5)}
          </span>
        </Row>
      </Section>
      <Section title="Sun & atmosphere">
        <Row label={`Time ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`}>
          <input type="range" min={0} max={23.75} step={0.25} defaultValue={L.timeOfDay} className="w-full accent-[#2ee6d6]" onPointerUp={(e) => savePatch({ lighting: { ...L, timeOfDay: Number(e.currentTarget.value) } })} onKeyUp={(e) => savePatch({ lighting: { ...L, timeOfDay: Number(e.currentTarget.value) } })} aria-label="Time of day" />
        </Row>
        <Row label={`Day ${L.dayOfYear}`}>
          <input type="range" min={1} max={365} step={1} defaultValue={L.dayOfYear} className="w-full accent-[#2ee6d6]" onPointerUp={(e) => savePatch({ lighting: { ...L, dayOfYear: Number(e.currentTarget.value) } })} aria-label="Day of year" />
        </Row>
        <Row label="Fog">
          <NumberInput value={L.fogDensity} min={0} max={0.02} step={0.0005} onCommit={(v) => savePatch({ lighting: { ...L, fogDensity: v } })} />
        </Row>
        <p className="text-[11px] text-fog-500">Sun position is computed from the environment latitude, date and local solar time (NOAA approximation).</p>
      </Section>
      <Section title="Terrain">
        <Row label="Mode">
          <Select value={T.mode} disabled={!canEdit} onChange={(e) => savePatch({ terrain: { ...T, mode: e.target.value as typeof T.mode } })} className="h-7 text-xs">
            <option value="flat">flat</option>
            <option value="procedural">procedural hills</option>
            <option value="grid" disabled={!T.gridLayerId}>
              elevation grid {T.gridLayerId ? '' : '(import on GIS page)'}
            </option>
          </Select>
        </Row>
        <Row label="Size m">
          <NumberInput value={T.size} min={200} max={20000} step={100} disabled={!canEdit} onCommit={(v) => savePatch({ terrain: { ...T, size: v } })} />
        </Row>
        {T.mode === 'procedural' && (
          <>
            <Row label="Amplitude m">
              <NumberInput value={T.amplitude} min={0} max={500} disabled={!canEdit} onCommit={(v) => savePatch({ terrain: { ...T, amplitude: v } })} />
            </Row>
            <Row label="Seed">
              <NumberInput value={T.seed} min={0} max={1_000_000} disabled={!canEdit} onCommit={(v) => savePatch({ terrain: { ...T, seed: Math.round(v) } })} />
            </Row>
          </>
        )}
        <Row label="Colour">
          <input type="color" disabled={!canEdit} value={T.color} onChange={(e) => savePatch({ terrain: { ...T, color: e.target.value } })} className="h-7 w-10 rounded border border-ink-600 bg-transparent" />
        </Row>
      </Section>
      <Section title="Shortcuts">
        <dl className="grid grid-cols-2 gap-x-2 gap-y-1 text-[11px] text-fog-400">
          {[
            ['Q W E R', 'select / move / rotate / scale'],
            ['M', 'measure'],
            ['Del', 'delete'],
            ['Ctrl+Z / Ctrl+Shift+Z', 'undo / redo'],
            ['Ctrl+D', 'duplicate'],
            ['Ctrl+S', 'save'],
            ['F', 'focus selection'],
            ['Esc', 'cancel / deselect'],
          ].map(([k, d]) => (
            <div key={k} className="contents">
              <dt className="readout text-fog-200">{k}</dt>
              <dd>{d}</dd>
            </div>
          ))}
        </dl>
      </Section>
    </>
  );
}
