'use client';
import { Box, Crosshair, Eye, EyeOff, Layers, Mountain, Trash2, Upload } from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { Suspense, useEffect, useState } from 'react';
import { api, del, errorMessage, get, patch } from '@/lib/api';
import { useApi } from '@/lib/useApi';
import type { GeoLayer, Sensor } from '@/lib/types';
import { PageHeader } from '@/components/AppShell';
import { EnvPicker, useEnvContext, useEnvParam } from '@/components/EnvPicker';
import { Badge, Button, EmptyState, Field, Input, Modal, NumberInput, Spinner, toast } from '@/components/ui';
import type { PickedFeature } from './MapView';

const MapView = dynamic(() => import('./MapView'), { ssr: false, loading: () => <div className="flex h-full items-center justify-center"><Spinner /></div> });

export default function MapPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <MapScreen />
    </Suspense>
  );
}

function MapScreen() {
  const { envId, setEnvId } = useEnvParam();
  const { ctx, error, reload: reloadCtx } = useEnvContext(envId);
  const layers = useApi<{ layers: GeoLayer[] }>(envId ? `/environments/${envId}/layers` : null);
  const sensors = useApi<{ sensors: Sensor[] }>(envId ? `/environments/${envId}/sensors` : null, { refreshMs: 15_000 });
  const [picked, setPicked] = useState<PickedFeature | null>(null);
  const [nearby, setNearby] = useState<{ at: { lat: number; lng: number }; features: NearbyFeature[] } | null>(null);
  const [extrude, setExtrude] = useState(true);
  const [showScene, setShowScene] = useState(true);
  const [importOpen, setImportOpen] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const canEdit = ctx ? (ctx.myRole === 'OWNER' || ctx.myRole === 'EDITOR') && !ctx.project.archived : false;

  useEffect(() => {
    setPicked(null);
    setNearby(null);
  }, [envId]);

  const onMapClick = async (at: { lat: number; lng: number }) => {
    if (!envId) return;
    try {
      const r = await get<{ features: NearbyFeature[] }>(`/environments/${envId}/gis/nearby?lat=${at.lat}&lon=${at.lng}&radius=50`);
      setNearby({ at, features: r.features });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const updateLayer = async (l: GeoLayer, body: Partial<Pick<GeoLayer, 'visible' | 'name'>> & { style?: GeoLayer['style'] }) => {
    const prev = layers.data;
    layers.setData({ layers: (prev?.layers ?? []).map((x) => (x.id === l.id ? { ...x, ...body, style: { ...x.style, ...body.style } } : x)) });
    try {
      await patch(`/layers/${l.id}`, body);
    } catch (e) {
      layers.setData(prev);
      toast.error(errorMessage(e));
    }
  };

  const removeLayer = async (l: GeoLayer) => {
    if (!confirm(`Delete layer "${l.name}"? Imported features are removed; scene objects created from it stay in the editor.`)) return;
    try {
      await del(`/layers/${l.id}`);
      toast.success('Layer deleted');
      await layers.reload();
      setReloadKey((k) => k + 1);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <div className="flex h-screen flex-col">
      <PageHeader
        title="GIS map"
        subtitle="Geographic view of the environment: scene objects, imported layers and sensors on a WGS84 basemap."
        actions={
          <>
            <EnvPicker envId={envId} onChange={setEnvId} projectId={ctx?.project.id} />
            {ctx && (
              <Link href={`/workspace/${ctx.environment.id}`}>
                <Button size="sm">
                  <Box className="h-3.5 w-3.5" /> Open 3D editor
                </Button>
              </Link>
            )}
          </>
        }
      />
      {error && <div className="p-8 text-sm text-rose">{error}</div>}
      {!envId && !error && (
        <div className="p-8">
          <EmptyState title="No environment selected">Create a project first, then pick it above.</EmptyState>
        </div>
      )}
      {ctx && (
        <div className="flex min-h-0 flex-1">
          <aside className="flex w-72 shrink-0 flex-col overflow-y-auto border-r border-ink-700 bg-ink-900/60">
            <div className="border-b border-ink-700 p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="label">View</span>
              </div>
              <label className="flex items-center gap-2 text-xs text-fog-200">
                <input type="checkbox" checked={showScene} onChange={(e) => setShowScene(e.target.checked)} /> Scene objects
              </label>
              <label className="mt-1 flex items-center gap-2 text-xs text-fog-200">
                <input type="checkbox" checked={extrude} onChange={(e) => setExtrude(e.target.checked)} /> 3D building extrusion
              </label>
              <p className="mt-2 text-[11px] text-fog-500">Scene objects load for the visible area at zoom ≥ 13.</p>
            </div>
            <div className="p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="label flex items-center gap-1.5">
                  <Layers className="h-3 w-3" /> GIS layers
                </span>
                {canEdit && (
                  <Button size="sm" variant="subtle" onClick={() => setImportOpen(true)} data-testid="gis-import-open">
                    <Upload className="h-3 w-3" /> Import
                  </Button>
                )}
              </div>
              {layers.loading && <Spinner />}
              {layers.data?.layers.length === 0 && <p className="text-xs text-fog-400">No layers yet. Import GeoJSON, CSV points (lat/lon columns) or an ESRI ASCII elevation grid.</p>}
              <ul className="space-y-2" data-testid="gis-layers">
                {layers.data?.layers.map((l) => (
                  <li key={l.id} className="rounded-md border border-ink-700 bg-ink-800/60 p-2">
                    <div className="flex items-center gap-2">
                      {l.kind === 'ELEVATION' ? <Mountain className="h-3.5 w-3.5 text-amber" /> : <span className="h-3 w-3 rounded-sm" style={{ background: l.style.color ?? '#38bdf8' }} />}
                      <span className="flex-1 truncate text-xs text-fog-100" title={l.name}>
                        {l.name}
                      </span>
                      {l.bbox && (
                        <button type="button" title="Zoom to layer" className="text-fog-400 hover:text-fog-100" onClick={() => window.dispatchEvent(new CustomEvent('dt:fit', { detail: l.bbox }))}>
                          <Crosshair className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {l.kind === 'VECTOR' && (
                        <button type="button" title="Toggle visibility" className="text-fog-400 hover:text-fog-100" onClick={() => updateLayer(l, { visible: !l.visible })} disabled={!canEdit}>
                          {l.visible ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                        </button>
                      )}
                      {canEdit && (
                        <button type="button" title="Delete layer" className="text-fog-400 hover:text-rose" onClick={() => removeLayer(l)}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                    <div className="mt-1 flex items-center gap-2 text-[10px] text-fog-500">
                      <Badge>{l.sourceFormat}</Badge>
                      <span>{l.featureCount.toLocaleString()} {l.kind === 'ELEVATION' ? 'cells' : 'features'}</span>
                      {l.kind === 'ELEVATION' && ctx.environment.terrain.gridLayerId === l.id && <Badge tone="amber">terrain</Badge>}
                    </div>
                    {l.kind === 'VECTOR' && canEdit && (
                      <div className="mt-2 flex items-center gap-2">
                        <input type="color" value={l.style.color ?? '#38bdf8'} onChange={(e) => updateLayer(l, { style: { color: e.target.value } })} className="h-6 w-8 rounded border border-ink-600 bg-transparent" aria-label="Layer colour" />
                        <input type="range" min={0.05} max={1} step={0.05} defaultValue={l.style.opacity ?? 0.6} onPointerUp={(e) => updateLayer(l, { style: { opacity: Number(e.currentTarget.value) } })} className="flex-1 accent-[#2ee6d6]" aria-label="Layer opacity" />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          </aside>
          <main className="relative min-w-0 flex-1">
            <MapView
              env={ctx.environment}
              layers={layers.data?.layers ?? []}
              sensors={sensors.data?.sensors ?? []}
              extrude={extrude}
              showScene={showScene}
              onPick={(f) => {
                setPicked(f);
                if (f) setNearby(null);
              }}
              onMapClick={onMapClick}
              reloadKey={reloadKey}
            />
            {(picked || nearby) && (
              <div className="glass absolute right-14 top-3 z-10 max-h-[70%] w-80 overflow-y-auto rounded-lg p-3 text-xs ring-1 ring-white/10" data-testid="map-inspect">
                <div className="mb-2 flex items-center justify-between">
                  <span className="label">{picked ? (picked.source === 'layer' ? `Layer · ${picked.layerName}` : picked.source === 'sensor' ? 'Sensor' : 'Scene object') : 'Nearby features (50 m)'}</span>
                  <button type="button" className="text-fog-400 hover:text-fog-100" onClick={() => { setPicked(null); setNearby(null); }}>
                    ×
                  </button>
                </div>
                {picked && (
                  <>
                    <div className="readout mb-2 text-[11px] text-fog-400">
                      {picked.lngLat.lat.toFixed(6)}, {picked.lngLat.lng.toFixed(6)}
                    </div>
                    <PropTable props={picked.properties} />
                    {picked.source === 'scene' && (
                      <Link href={`/workspace/${ctx.environment.id}`} className="mt-2 inline-block text-signal">
                        Edit in 3D editor →
                      </Link>
                    )}
                    {picked.source === 'sensor' && (
                      <Link href={`/monitoring?env=${ctx.environment.id}&sensor=${picked.id}`} className="mt-2 inline-block text-signal">
                        Open in monitoring →
                      </Link>
                    )}
                  </>
                )}
                {nearby && (
                  <>
                    <div className="readout mb-2 text-[11px] text-fog-400">
                      {nearby.at.lat.toFixed(6)}, {nearby.at.lng.toFixed(6)}
                    </div>
                    {nearby.features.length === 0 && <p className="text-fog-400">No imported GIS features within 50 m (PostGIS geodesic search).</p>}
                    <ul className="space-y-1.5">
                      {nearby.features.map((f) => (
                        <li key={f.id} className="rounded bg-ink-800/70 p-1.5">
                          <div className="flex justify-between">
                            <span className="text-fog-200">{String((f.properties as Record<string, unknown>)?.name ?? f.geomType)}</span>
                            <span className="readout text-fog-400">{f.distance.toFixed(1)} m</span>
                          </div>
                          <div className="text-[10px] text-fog-500">{f.layerName}</div>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            )}
          </main>
        </div>
      )}
      {ctx && (
        <ImportModal
          open={importOpen}
          onClose={() => setImportOpen(false)}
          envId={ctx.environment.id}
          onDone={async () => {
            reloadCtx();
            await layers.reload();
            setReloadKey((k) => k + 1);
          }}
        />
      )}
    </div>
  );
}

interface NearbyFeature {
  id: string;
  layerId: string;
  layerName: string;
  properties: unknown;
  geomType: string;
  distance: number;
}

function PropTable({ props }: { props: Record<string, unknown> }) {
  const entries = Object.entries(props).filter(([, v]) => v !== '' && v != null);
  if (!entries.length) return <p className="text-fog-500">No attributes</p>;
  return (
    <table className="w-full">
      <tbody>
        {entries.slice(0, 40).map(([k, v]) => (
          <tr key={k} className="border-b border-white/5">
            <td className="py-0.5 pr-2 align-top text-fog-400">{k}</td>
            <td className="readout break-all py-0.5 text-fog-100">{typeof v === 'object' ? JSON.stringify(v) : String(v)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ImportModal({ open, onClose, envId, onDone }: { open: boolean; onClose: () => void; envId: string; onDone: () => Promise<void> }) {
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState('');
  const [createObjects, setCreateObjects] = useState(true);
  const [height, setHeight] = useState(12);
  const [mpf, setMpf] = useState(3.2);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const ext = file?.name.split('.').pop()?.toLowerCase();

  const submit = async () => {
    if (!file) return;
    setBusy(true);
    setErr(null);
    const fd = new FormData();
    fd.append('file', file);
    if (name.trim()) fd.append('layerName', name.trim());
    fd.append('createSceneObjects', String(createObjects));
    fd.append('defaultBuildingHeight', String(height));
    fd.append('metersPerFloor', String(mpf));
    try {
      const r = await api<{ layer: GeoLayer; createdObjects: number; elevation?: { min: number; max: number } }>(`/environments/${envId}/gis/import`, { method: 'POST', body: fd });
      toast.success(
        r.elevation
          ? `Elevation grid imported (${r.elevation.min.toFixed(0)}–${r.elevation.max.toFixed(0)} m) and set as terrain`
          : `Imported ${r.layer.featureCount} features${r.createdObjects ? `, created ${r.createdObjects} scene objects` : ''}`,
      );
      await onDone();
      setFile(null);
      setName('');
      onClose();
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Import GIS data">
      <div className="space-y-3">
        <Field label="File" hint=".geojson / .json (FeatureCollection, WGS84), .csv (lat & lon columns), .asc (ESRI ASCII grid in decimal degrees) — max 50 MB">
          <input type="file" accept=".geojson,.json,.csv,.asc" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="block w-full text-xs text-fog-300 file:mr-3 file:rounded file:border-0 file:bg-ink-700 file:px-3 file:py-1.5 file:text-fog-100" data-testid="gis-file" />
        </Field>
        <Field label="Layer name (optional)">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={file?.name.replace(/\.[^.]+$/, '') ?? ''} />
        </Field>
        {ext !== 'asc' && (
          <>
            <label className="flex items-center gap-2 text-sm text-fog-200">
              <input type="checkbox" checked={createObjects} onChange={(e) => setCreateObjects(e.target.checked)} />
              Create 3D scene objects (buildings, roads, trees, zones, markers)
            </label>
            {createObjects && (
              <div className="grid grid-cols-2 gap-3">
                <Field label="Default building height (m)" hint="Used when a feature has no height / building:levels">
                  <NumberInput value={height} min={1} max={500} onCommit={setHeight} />
                </Field>
                <Field label="Metres per floor">
                  <NumberInput value={mpf} min={2} max={10} step={0.1} onCommit={setMpf} />
                </Field>
              </div>
            )}
            <p className="text-[11px] text-fog-500">
              Classification follows OpenStreetMap tags (building, highway, natural=tree, landuse/leisure/amenity). Features more than 50 km from the environment origin are rejected.
            </p>
          </>
        )}
        {ext === 'asc' && <p className="text-[11px] text-fog-500">The grid becomes the environment terrain; heights are relative to the elevation at the environment origin.</p>}
        {err && <p className="rounded bg-rose/10 p-2 text-xs text-rose" data-testid="gis-error">{err}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={submit} disabled={!file} loading={busy} data-testid="gis-import-submit">
            Import
          </Button>
        </div>
      </div>
    </Modal>
  );
}
