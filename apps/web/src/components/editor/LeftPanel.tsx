'use client';
import clsx from 'clsx';
import { Building2, Eye, EyeOff, Lock, MapPin, Search, Shapes, Trees, Unlock, Waypoints, Box, Package, Radio } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { useApi } from '@/lib/useApi';
import type { Asset, SceneObject } from '@/lib/types';
import { Input, Tabs } from '@/components/ui';
import { useEditor } from '@/stores/editor';
import { TEMPLATE_GROUPS } from './templates';
import { focusOn } from './focus';

const TYPE_ICON: Record<string, ReactNode> = {
  BUILDING: <Building2 className="h-3.5 w-3.5" />,
  ROAD: <Waypoints className="h-3.5 w-3.5" />,
  TREE: <Trees className="h-3.5 w-3.5" />,
  ZONE: <Shapes className="h-3.5 w-3.5" />,
  MARKER: <MapPin className="h-3.5 w-3.5" />,
  MODEL: <Package className="h-3.5 w-3.5" />,
  SENSOR: <Radio className="h-3.5 w-3.5" />,
  PROP: <Box className="h-3.5 w-3.5" />,
};

export function LeftPanel({ projectId }: { projectId: string }) {
  const [tab, setTab] = useState<'library' | 'outliner' | 'layers'>('library');
  return (
    <aside className="flex w-64 shrink-0 flex-col border-r border-ink-700 bg-ink-900/95">
      <div className="border-b border-ink-700 px-2 pt-2">
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { id: 'library', label: 'Library' },
            { id: 'outliner', label: 'Outliner' },
            { id: 'layers', label: 'Layers' },
          ]}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === 'library' && <Library projectId={projectId} />}
        {tab === 'outliner' && <Outliner />}
        {tab === 'layers' && <Layers />}
      </div>
    </aside>
  );
}

function Library({ projectId }: { projectId: string }) {
  const { template, setTemplate, canEdit } = useEditor();
  const assets = useApi<{ assets: Asset[] }>(`/projects/${projectId}/assets`);
  const models = (assets.data?.assets ?? []).filter((a) => a.kind === 'MODEL');
  if (!canEdit) return <p className="p-3 text-xs text-fog-400">You have view access only. Ask a project owner for the Editor role to add objects.</p>;
  return (
    <div className="space-y-4 p-3">
      {TEMPLATE_GROUPS.map((g) => (
        <div key={g.group}>
          <div className="label mb-1.5">{g.group}</div>
          <div className="grid grid-cols-2 gap-1.5">
            {g.items.map((t) => (
              <button
                key={t.key}
                type="button"
                data-testid={`tpl-${t.key}`}
                onClick={() => setTemplate(template?.key === t.key ? null : t)}
                className={clsx(
                  'flex items-center gap-1.5 rounded-md border px-2 py-1.5 text-left text-xs transition-colors',
                  template?.key === t.key ? 'border-signal/60 bg-signal/10 text-signal' : 'border-ink-700 bg-ink-800 text-fog-200 hover:border-ink-500',
                )}
              >
                {TYPE_ICON[t.type]}
                <span className="truncate">{t.label}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
      <div>
        <div className="label mb-1.5">Imported models</div>
        {models.length === 0 ? (
          <p className="text-xs text-fog-400">
            Upload .glb / .gltf files on the project&apos;s Assets tab to place them here.
          </p>
        ) : (
          <div className="space-y-1">
            {models.map((a) => {
              const key = `asset:${a.id}`;
              return (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => setTemplate(template?.key === key ? null : { key, label: a.filename.replace(/\.(glb|gltf)$/i, ''), type: 'MODEL', defaults: { assetId: a.id, layer: 'models' } })}
                  className={clsx(
                    'flex w-full items-center gap-1.5 rounded-md border px-2 py-1.5 text-left text-xs',
                    template?.key === key ? 'border-signal/60 bg-signal/10 text-signal' : 'border-ink-700 bg-ink-800 text-fog-200 hover:border-ink-500',
                  )}
                >
                  <Package className="h-3.5 w-3.5" />
                  <span className="truncate">{a.filename}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
      <p className="text-[11px] leading-relaxed text-fog-500">
        Roads and zones are drawn with the pen tools in the toolbar. GIS data (GeoJSON, CSV points, elevation grids) can be imported on the GIS map page.
      </p>
    </div>
  );
}

function Outliner() {
  const { objects, selected, select, hiddenLayers } = useEditor();
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return Object.values(objects)
      .filter((o) => (!type || o.type === type) && (!needle || o.name.toLowerCase().includes(needle)))
      .sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name));
  }, [objects, q, type]);
  const shown = list.slice(0, 500);
  return (
    <div className="p-2">
      <div className="relative mb-2">
        <Search className="pointer-events-none absolute left-2 top-2.5 h-3.5 w-3.5 text-fog-500" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter objects" className="h-8 pl-7 text-xs" />
      </div>
      <div className="mb-2 flex flex-wrap gap-1">
        {['', 'BUILDING', 'ROAD', 'TREE', 'ZONE', 'PROP', 'MODEL', 'MARKER'].map((t) => (
          <button key={t || 'all'} type="button" onClick={() => setType(t)} className={clsx('rounded px-1.5 py-0.5 text-[10px]', type === t ? 'bg-signal/15 text-signal' : 'bg-ink-800 text-fog-400 hover:text-fog-200')}>
            {t ? t.toLowerCase() : 'all'}
          </button>
        ))}
      </div>
      <ul className="space-y-px" data-testid="outliner">
        {shown.map((o) => (
          <OutlinerRow key={o.id} o={o} active={selected.includes(o.id)} dim={hiddenLayers.has(o.layer) || !o.visible} onSelect={(add) => select(o.id, add)} />
        ))}
      </ul>
      {list.length > shown.length && <p className="mt-2 text-[11px] text-fog-500">Showing 500 of {list.length}. Refine the filter to see more.</p>}
      {list.length === 0 && <p className="p-2 text-xs text-fog-500">No objects.</p>}
    </div>
  );
}

function OutlinerRow({ o, active, dim, onSelect }: { o: SceneObject; active: boolean; dim: boolean; onSelect: (additive: boolean) => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={(e) => onSelect(e.shiftKey || e.ctrlKey || e.metaKey)}
        onDoubleClick={() => focusOn(o.position[0], o.position[2], Math.max(20, (o.building?.height ?? 10) * 1.5))}
        className={clsx('flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs', active ? 'bg-signal/12 text-signal' : 'text-fog-200 hover:bg-ink-800', dim && 'opacity-45')}
      >
        <span className="text-fog-400">{TYPE_ICON[o.type]}</span>
        <span className="flex-1 truncate">{o.name}</span>
        {o.id.startsWith('tmp_') && <span className="h-1.5 w-1.5 rounded-full bg-amber" title="Unsaved" />}
        {o.locked && <Lock className="h-3 w-3 text-fog-500" />}
      </button>
    </li>
  );
}

function Layers() {
  const { objects, hiddenLayers, lockedLayers, toggleLayer, activeLayer, setActiveLayer, canEdit } = useEditor();
  const [newLayer, setNewLayer] = useState('');
  const layers = useMemo(() => {
    const m = new Map<string, number>();
    for (const o of Object.values(objects)) m.set(o.layer, (m.get(o.layer) ?? 0) + 1);
    if (!m.has(activeLayer)) m.set(activeLayer, 0);
    return [...m].sort((a, b) => a[0].localeCompare(b[0]));
  }, [objects, activeLayer]);
  return (
    <div className="p-2">
      <ul className="space-y-px" data-testid="layers">
        {layers.map(([name, count]) => (
          <li key={name} className={clsx('flex items-center gap-1 rounded px-2 py-1 text-xs', activeLayer === name ? 'bg-ink-750' : 'hover:bg-ink-800')}>
            <button type="button" className="flex flex-1 items-center gap-2 truncate text-left text-fog-200" onClick={() => setActiveLayer(name)} title="Set as active layer for new objects">
              <span className={clsx('h-1.5 w-1.5 rounded-full', activeLayer === name ? 'bg-signal' : 'bg-ink-500')} />
              <span className="truncate">{name}</span>
              <span className="readout text-fog-500">{count}</span>
            </button>
            <button type="button" aria-label={`Toggle visibility of ${name}`} onClick={() => toggleLayer(name, 'hidden')} className="p-1 text-fog-400 hover:text-fog-100">
              {hiddenLayers.has(name) ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            </button>
            <button type="button" aria-label={`Toggle lock of ${name}`} onClick={() => toggleLayer(name, 'locked')} className="p-1 text-fog-400 hover:text-fog-100">
              {lockedLayers.has(name) ? <Lock className="h-3.5 w-3.5 text-amber" /> : <Unlock className="h-3.5 w-3.5" />}
            </button>
          </li>
        ))}
      </ul>
      {canEdit && (
        <form
          className="mt-3 flex gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            const n = newLayer.trim().slice(0, 60);
            if (n) setActiveLayer(n);
            setNewLayer('');
          }}
        >
          <Input value={newLayer} onChange={(e) => setNewLayer(e.target.value)} placeholder="New layer name" className="h-8 text-xs" />
        </form>
      )}
      <p className="mt-3 text-[11px] leading-relaxed text-fog-500">Layer visibility and locks are view settings for your session. Each object stores its layer name; new objects go to the active layer.</p>
    </div>
  );
}
