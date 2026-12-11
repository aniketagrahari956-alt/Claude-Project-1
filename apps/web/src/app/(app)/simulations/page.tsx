'use client';
import { simulationParamsSchema, type SimFrameDTO, type SimulationParams } from '@dt/shared';
import clsx from 'clsx';
import { Box, Download, GitCompare, Pause, Play, Plus, Save, Square, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { del, download, errorMessage, get, patch, post } from '@/lib/api';
import { realtime } from '@/lib/realtime';
import { useApi } from '@/lib/useApi';
import type { SimulationConfig, SimulationRun } from '@/lib/types';
import { PageHeader } from '@/components/AppShell';
import { LineChart, SERIES_COLORS, type Series } from '@/components/charts';
import { EnvPicker, useEnvContext, useEnvParam } from '@/components/EnvPicker';
import { Badge, Button, EmptyState, Field, Input, Modal, Select, Spinner, Stat, Tabs, timeAgo, toast } from '@/components/ui';
import { fmtClock } from '@/components/editor/SimDock';
import { ParamsForm } from './ParamsForm';

const KINDS = ['COMBINED', 'TRAFFIC', 'PEDESTRIAN', 'ENVIRONMENT'] as const;

const CHARTS: { title: string; keys: string[]; labels: string[]; fmt?: (v: number) => string }[] = [
  { title: 'Vehicles', keys: ['traffic.vehicles', 'traffic.stoppedVehicles'], labels: ['active', 'stopped'] },
  { title: 'Average speed (km/h)', keys: ['traffic.avgSpeedKmh'], labels: ['avg speed'] },
  { title: 'Congestion index', keys: ['traffic.congestionIndex'], labels: ['1 − v/v_free'], fmt: (v) => v.toFixed(2) },
  { title: 'Throughput (trips/min)', keys: ['traffic.throughputPerMin'], labels: ['throughput'] },
  { title: 'Pedestrian density (p/m²)', keys: ['ped.maxDensity', 'ped.meanOccupiedDensity'], labels: ['max', 'mean occupied'], fmt: (v) => v.toFixed(2) },
  { title: 'Pedestrian speed (m/s)', keys: ['ped.avgSpeed'], labels: ['avg speed'], fmt: (v) => v.toFixed(2) },
  { title: 'Temperature (°C) & RH (%)', keys: ['env.temperatureC', 'env.relativeHumidity'], labels: ['temperature', 'humidity'] },
  { title: 'PM2.5 (µg/m³)', keys: ['env.meanPm25', 'env.maxPm25'], labels: ['mean', 'max'] },
  { title: 'Solar irradiance (W/m²)', keys: ['env.irradianceWm2'], labels: ['GHI (clear sky)'] },
];

export default function SimulationsPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <SimulationsScreen />
    </Suspense>
  );
}

function SimulationsScreen() {
  const { envId, setEnvId } = useEnvParam();
  const { ctx } = useEnvContext(envId);
  const configs = useApi<{ simulations: SimulationConfig[] }>(envId ? `/environments/${envId}/simulations` : null, { refreshMs: 10_000 });
  const world = useApi<{ roads: number; zones: number; obstacles: number; movers: number; network: { edges: number; junctions: number; totalLengthKm: number; nodes: unknown[] } }>(envId ? `/environments/${envId}/simulation-world` : null);
  const [selected, setSelected] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const canRun = ctx ? (ctx.myRole === 'OWNER' || ctx.myRole === 'EDITOR') && !ctx.project.archived : false;
  const list = configs.data?.simulations ?? [];
  const cfg = list.find((c) => c.id === selected) ?? null;

  useEffect(() => {
    if (list.length && !list.some((c) => c.id === selected)) setSelected(list[0]!.id);
    if (!list.length) setSelected(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [configs.data]);

  return (
    <div className="flex min-h-screen flex-col">
      <PageHeader
        title="Simulation control"
        subtitle="Configure, run, compare and export traffic, pedestrian and environmental simulations."
        actions={
          <>
            <EnvPicker envId={envId} onChange={setEnvId} projectId={ctx?.project.id} />
            {ctx && (
              <Link href={`/workspace/${ctx.environment.id}`}>
                <Button size="sm">
                  <Box className="h-3.5 w-3.5" /> 3D view
                </Button>
              </Link>
            )}
          </>
        }
      />
      {!envId && (
        <div className="p-8">
          <EmptyState title="No environment selected">Pick a project and environment above.</EmptyState>
        </div>
      )}
      {ctx && (
        <div className="grid flex-1 grid-cols-[300px_1fr] gap-0">
          <aside className="border-r border-ink-700 bg-ink-900/40 p-4">
            <div className="mb-3 flex items-center justify-between">
              <span className="label">Configurations</span>
              {canRun && (
                <Button size="sm" variant="subtle" onClick={() => setCreateOpen(true)} data-testid="sim-new">
                  <Plus className="h-3 w-3" /> New
                </Button>
              )}
            </div>
            {list.length === 0 && !configs.loading && <p className="text-xs text-fog-400">No configurations yet.</p>}
            <ul className="space-y-1.5" data-testid="sim-configs">
              {list.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => setSelected(c.id)}
                    className={clsx('w-full rounded-md border p-2.5 text-left', selected === c.id ? 'border-signal/50 bg-signal/8' : 'border-ink-700 bg-ink-800/50 hover:border-ink-500')}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm text-fog-100">{c.name}</span>
                      <Badge tone="violet">{c.kind.toLowerCase()}</Badge>
                    </div>
                    <div className="mt-1 flex items-center gap-2 text-[11px] text-fog-400">
                      {c.latestRun ? <RunStatus status={c.latestRun.status} /> : <span>never run</span>}
                      <span>· {c._count?.runs ?? 0} runs</span>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
            <div className="mt-6 rounded-md border border-ink-700 bg-ink-800/40 p-3">
              <div className="label mb-2">Simulation world (saved scene)</div>
              {world.data ? (
                <dl className="grid grid-cols-2 gap-y-1 text-xs">
                  <dt className="text-fog-400">Roads</dt>
                  <dd className="readout text-right">{world.data.roads}</dd>
                  <dt className="text-fog-400">Graph nodes / edges</dt>
                  <dd className="readout text-right">
                    {world.data.network.nodes.length} / {world.data.network.edges}
                  </dd>
                  <dt className="text-fog-400">Junctions</dt>
                  <dd className="readout text-right">{world.data.network.junctions}</dd>
                  <dt className="text-fog-400">Lane-km (directed)</dt>
                  <dd className="readout text-right">{world.data.network.totalLengthKm}</dd>
                  <dt className="text-fog-400">Walkable zones</dt>
                  <dd className="readout text-right">{world.data.zones}</dd>
                  <dt className="text-fog-400">Building obstacles</dt>
                  <dd className="readout text-right">{world.data.obstacles}</dd>
                  <dt className="text-fog-400">Moving objects</dt>
                  <dd className="readout text-right">{world.data.movers}</dd>
                </dl>
              ) : (
                <Spinner />
              )}
              {world.data && world.data.roads === 0 && <p className="mt-2 text-[11px] text-amber">No roads: traffic will be idle. Draw roads in the 3D editor or import a GeoJSON road network.</p>}
            </div>
          </aside>
          <main className="min-w-0 p-6">
            {cfg ? (
              <ConfigDetail key={cfg.id} cfg={cfg} canRun={canRun} onChanged={() => configs.reload(true)} onDeleted={() => { setSelected(null); void configs.reload(); }} />
            ) : (
              <EmptyState title="Create a simulation configuration" action={canRun && <Button variant="primary" onClick={() => setCreateOpen(true)}>New configuration</Button>}>
                A configuration holds model parameters. Each run snapshots the parameters and the saved scene, so results stay reproducible.
              </EmptyState>
            )}
          </main>
        </div>
      )}
      {ctx && (
        <CreateModal
          open={createOpen}
          onClose={() => setCreateOpen(false)}
          envId={ctx.environment.id}
          onCreated={async (id) => {
            await configs.reload();
            setSelected(id);
          }}
        />
      )}
    </div>
  );
}

function RunStatus({ status }: { status: SimulationRun['status'] }) {
  const tone = status === 'RUNNING' ? 'signal' : status === 'PAUSED' ? 'amber' : status === 'FAILED' ? 'rose' : status === 'COMPLETED' ? 'lime' : 'neutral';
  return <Badge tone={tone}>{status.toLowerCase()}</Badge>;
}

function CreateModal({ open, onClose, envId, onCreated }: { open: boolean; onClose: () => void; envId: string; onCreated: (id: string) => Promise<void> }) {
  const [name, setName] = useState('Morning peak');
  const [kind, setKind] = useState<(typeof KINDS)[number]>('COMBINED');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      const r = await post<{ simulation: SimulationConfig }>(`/environments/${envId}/simulations`, { name, kind, params: {} });
      await onCreated(r.simulation.id);
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title="New simulation configuration">
      <div className="space-y-3">
        <Field label="Name">
          <Input value={name} onChange={(e) => setName(e.target.value)} data-testid="sim-name" />
        </Field>
        <Field label="Kind" hint="Combined runs traffic, pedestrians and environment together (pollution uses live traffic).">
          <Select value={kind} onChange={(e) => setKind(e.target.value as (typeof KINDS)[number])}>
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {k.toLowerCase()}
              </option>
            ))}
          </Select>
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={submit} loading={busy} disabled={!name.trim()} data-testid="sim-create">
            Create
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function ConfigDetail({ cfg, canRun, onChanged, onDeleted }: { cfg: SimulationConfig; canRun: boolean; onChanged: () => void; onDeleted: () => void }) {
  const [tab, setTab] = useState<'run' | 'params' | 'history' | 'compare'>('run');
  const runs = useApi<{ runs: SimulationRun[] }>(`/simulations/${cfg.id}/runs`);
  const active = cfg.latestRun && (cfg.latestRun.status === 'RUNNING' || cfg.latestRun.status === 'PAUSED') ? cfg.latestRun : null;
  const [liveRunId, setLiveRunId] = useState<string | null>(active?.id ?? null);
  useEffect(() => {
    if (active) setLiveRunId(active.id);
  }, [active?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const start = async () => {
    try {
      const r = await post<{ run: SimulationRun; network: { nodes: number }; world: { roads: number; zones: number } }>(`/simulations/${cfg.id}/runs`);
      setLiveRunId(r.run.id);
      setTab('run');
      toast.success(`Run started (${r.world.roads} roads, ${r.network.nodes} graph nodes, ${r.world.zones} walkable zones)`);
      onChanged();
      void runs.reload(true);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const remove = async () => {
    if (!confirm(`Delete "${cfg.name}" and all of its runs and metrics?`)) return;
    try {
      await del(`/simulations/${cfg.id}`);
      toast.success('Configuration deleted');
      onDeleted();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{cfg.name}</h2>
          <p className="text-xs text-fog-400">
            {cfg.kind.toLowerCase()} · seed {cfg.params.seed} · {cfg.params.durationSeconds ? `${Math.round(cfg.params.durationSeconds / 60)} min` : 'unlimited'} from {fmtClock(cfg.params.startHour)}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {canRun && !active && (
            <Button variant="primary" onClick={start} data-testid="sim-run">
              <Play className="h-3.5 w-3.5" /> Start run
            </Button>
          )}
          {canRun && (
            <Button variant="ghost" size="icon" onClick={remove} title="Delete configuration" disabled={!!active}>
              <Trash2 className="h-4 w-4" />
            </Button>
          )}
        </div>
      </div>
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'run', label: 'Live run' },
          { id: 'params', label: 'Parameters' },
          { id: 'history', label: `History (${runs.data?.runs.length ?? 0})` },
          { id: 'compare', label: 'Compare' },
        ]}
      />
      <div className="mt-5">
        {tab === 'run' &&
          (liveRunId ? (
            <LiveRun runId={liveRunId} canRun={canRun} onEnded={() => { onChanged(); void runs.reload(true); }} />
          ) : (
            <EmptyState title="No active run">{canRun ? 'Start a run to watch it live here and in the 3D editor.' : 'Runs started by editors appear here live.'}</EmptyState>
          ))}
        {tab === 'params' && <ParamsTab cfg={cfg} canEdit={canRun} onSaved={onChanged} />}
        {tab === 'history' && <History runs={runs.data?.runs ?? []} />}
        {tab === 'compare' && <Compare runs={(runs.data?.runs ?? []).filter((r) => r.status !== 'RUNNING' && r.status !== 'PAUSED')} />}
      </div>
      <p className="mt-8 max-w-3xl text-[11px] leading-relaxed text-fog-500">
        Models: Intelligent Driver Model car-following with first-come junction reservations; Helbing social-force pedestrians with Fruin level-of-service density; diurnal temperature, Magnus humidity, NOAA solar position with Haurwitz clear-sky irradiance; grid advection–diffusion for PM2.5 with a fixed per-vehicle emission factor. Parameters are uncalibrated defaults from the literature — results are useful for comparing scenarios on the same scene, not as validated forecasts.
      </p>
    </div>
  );
}

function ParamsTab({ cfg, canEdit, onSaved }: { cfg: SimulationConfig; canEdit: boolean; onSaved: () => void }) {
  const [params, setParams] = useState<SimulationParams>(() => simulationParamsSchema.parse(cfg.params));
  const [name, setName] = useState(cfg.name);
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(params) !== JSON.stringify(simulationParamsSchema.parse(cfg.params)) || name !== cfg.name;
  const save = async () => {
    setBusy(true);
    try {
      await patch(`/simulations/${cfg.id}`, { name, params });
      toast.success('Parameters saved');
      onSaved();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="max-w-3xl space-y-4">
      <Field label="Name">
        <Input value={name} onChange={(e) => setName(e.target.value)} disabled={!canEdit} />
      </Field>
      <ParamsForm value={params} onChange={setParams} kind={cfg.kind} disabled={!canEdit} />
      {canEdit && (
        <div className="flex gap-2">
          <Button variant="primary" onClick={save} loading={busy} disabled={!dirty}>
            <Save className="h-3.5 w-3.5" /> Save parameters
          </Button>
          <Button variant="ghost" onClick={() => setParams(simulationParamsSchema.parse({}))}>
            Reset to defaults
          </Button>
        </div>
      )}
    </div>
  );
}

function LiveRun({ runId, canRun, onEnded }: { runId: string; canRun: boolean; onEnded: () => void }) {
  const [run, setRun] = useState<SimulationRun | null>(null);
  const [live, setLive] = useState<{ paused: boolean; timeScale: number } | null>(null);
  const [frame, setFrame] = useState<SimFrameDTO | null>(null);
  const hist = useRef<Record<string, [number, number][]>>({});
  const [, force] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    hist.current = {};
    let alive = true;
    const load = async () => {
      const r = await get<{ run: SimulationRun; live: { paused: boolean; timeScale: number } | null }>(`/runs/${runId}`);
      if (!alive) return;
      setRun(r.run);
      setLive(r.live);
      // seed charts with what was already recorded
      const m = await get<{ series: Record<string, [number, number][]> }>(`/runs/${runId}/metrics?maxPoints=400`);
      if (alive) {
        hist.current = m.series;
        force((x) => x + 1);
      }
    };
    void load();
    const off = realtime?.subscribe(`sim:${runId}`, (msg) => {
      if (msg.type === 'sim.frame') {
        setFrame(msg.frame);
        const t = msg.frame.simTime;
        for (const [k, v] of Object.entries(msg.frame.metrics)) {
          const s = (hist.current[k] ??= []);
          const last = s[s.length - 1];
          if (!last || t - last[0] >= 2) s.push([t, v]);
          if (s.length > 1500) s.splice(0, s.length - 1500);
        }
        force((x) => x + 1);
      } else if (msg.type === 'sim.status') {
        setRun((r) => (r ? { ...r, status: msg.status as SimulationRun['status'], summary: (msg.summary as Record<string, number>) ?? r.summary } : r));
        if (msg.status !== 'RUNNING' && msg.status !== 'PAUSED') onEnded();
      }
    });
    return () => {
      alive = false;
      off?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runId]);

  const control = async (action: 'pause' | 'resume' | 'stop' | 'speed', timeScale?: number) => {
    setBusy(true);
    try {
      const r = await post<{ status: string; timeScale?: number }>(`/runs/${runId}/control`, { action, timeScale });
      setRun((x) => (x ? { ...x, status: r.status as SimulationRun['status'] } : x));
      setLive((l) => ({ paused: r.status === 'PAUSED', timeScale: r.timeScale ?? l?.timeScale ?? 1 }));
      if (action === 'stop') onEnded();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (!run) return <Spinner />;
  const m = frame?.metrics ?? run.summary ?? {};
  const isLive = run.status === 'RUNNING' || run.status === 'PAUSED';
  return (
    <div className="space-y-5" data-testid="live-run">
      <div className="flex flex-wrap items-center gap-3">
        <RunStatus status={run.status} />
        <span className="readout text-sm text-fog-200">
          {frame ? `${fmtClock(frame.clockHour)} · t = ${Math.round(frame.simTime)} s` : `t = ${Math.round(run.simTimeSeconds)} s`}
        </span>
        {isLive && canRun && (
          <div className="ml-auto flex items-center gap-2">
            {run.status === 'RUNNING' ? (
              <Button size="sm" onClick={() => control('pause')} disabled={busy}>
                <Pause className="h-3 w-3" /> Pause
              </Button>
            ) : (
              <Button size="sm" variant="primary" onClick={() => control('resume')} disabled={busy}>
                <Play className="h-3 w-3" /> Resume
              </Button>
            )}
            <Select value={String(live?.timeScale ?? 1)} onChange={(e) => control('speed', Number(e.target.value))} className="h-7 w-24 text-xs" aria-label="Speed">
              {[0.5, 1, 2, 5, 10, 20, 60, 120, 300, 600].map((s) => (
                <option key={s} value={s}>
                  {s}× speed
                </option>
              ))}
            </Select>
            <Button size="sm" variant="danger" onClick={() => control('stop')} disabled={busy} data-testid="sim-stop-run">
              <Square className="h-3 w-3" /> Stop
            </Button>
          </div>
        )}
        {!isLive && (
          <Button size="sm" className="ml-auto" onClick={() => download(`/runs/${runId}/export`)}>
            <Download className="h-3 w-3" /> Export CSV
          </Button>
        )}
      </div>
      {run.error && <p className="rounded bg-rose/10 p-2 text-xs text-rose">{run.error}</p>}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
        <Stat label="Vehicles" value={fmt(m['traffic.vehicles'])} />
        <Stat label="Avg speed" value={fmt(m['traffic.avgSpeedKmh'], 1)} unit="km/h" />
        <Stat label="Congestion" value={fmt(m['traffic.congestionIndex'] != null ? m['traffic.congestionIndex'] * 100 : undefined)} unit="%" tone={(m['traffic.congestionIndex'] ?? 0) > 0.5 ? 'amber' : undefined} />
        <Stat label="Trips completed" value={fmt(m['traffic.completedTrips'])} />
        <Stat label="Pedestrians" value={fmt(m['ped.count'])} />
        <Stat label="PM2.5 mean" value={fmt(m['env.meanPm25'], 1)} unit="µg/m³" tone={(m['env.meanPm25'] ?? 0) > 25 ? 'rose' : undefined} />
      </div>
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="grid gap-4 md:grid-cols-2">
          {CHARTS.map((c) => {
            const series: Series[] = c.keys.map((k, i) => ({ name: c.labels[i]!, color: SERIES_COLORS[i], points: hist.current[k] ?? [] })).filter((s) => s.points.length);
            if (!series.length) return null;
            return (
              <div key={c.title} className="panel p-3">
                <div className="label mb-1">{c.title}</div>
                <LineChart series={series} height={140} xFormat={fmtSimT} yFormat={c.fmt} />
              </div>
            );
          })}
        </div>
        <div className="panel p-3">
          <div className="label mb-2">Top-down view</div>
          <TopDown frame={frame} />
          <p className="mt-2 text-[11px] text-fog-500">Vehicles amber, pedestrians violet, moving objects pink. Open the 3D view for the full scene.</p>
        </div>
      </div>
    </div>
  );
}

const fmtSimT = (v: number) => (v < 120 ? `${Math.round(v)}s` : v < 7200 ? `${Math.round(v / 60)}m` : `${(v / 3600).toFixed(1)}h`);
const fmt = (v: number | undefined, d = 0) => (v == null ? '—' : v.toFixed(d));

/** Cheap 2D canvas view of a frame (auto-fits to the agents' extent). */
function TopDown({ frame }: { frame: SimFrameDTO | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const bounds = useRef<{ minX: number; maxX: number; minZ: number; maxZ: number } | null>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c || !frame) return;
    const ctx = c.getContext('2d')!;
    const W = c.width;
    const H = c.height;
    const pts: number[] = [];
    for (let i = 0; i < frame.vehicles.length; i += 3) pts.push(frame.vehicles[i]!, frame.vehicles[i + 1]!);
    for (let i = 0; i < frame.pedestrians.length; i += 3) pts.push(frame.pedestrians[i]!, frame.pedestrians[i + 1]!);
    if (pts.length) {
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (let i = 0; i < pts.length; i += 2) {
        minX = Math.min(minX, pts[i]!); maxX = Math.max(maxX, pts[i]!);
        minZ = Math.min(minZ, pts[i + 1]!); maxZ = Math.max(maxZ, pts[i + 1]!);
      }
      const b = bounds.current;
      // only grow the view so it doesn't jitter
      bounds.current = b ? { minX: Math.min(b.minX, minX), maxX: Math.max(b.maxX, maxX), minZ: Math.min(b.minZ, minZ), maxZ: Math.max(b.maxZ, maxZ) } : { minX, maxX, minZ, maxZ };
    }
    const b = bounds.current ?? { minX: -100, maxX: 100, minZ: -100, maxZ: 100 };
    const span = Math.max(b.maxX - b.minX, b.maxZ - b.minZ, 50) * 1.1;
    const cx = (b.minX + b.maxX) / 2;
    const cz = (b.minZ + b.maxZ) / 2;
    const sx = (x: number) => W / 2 + ((x - cx) / span) * W;
    const sz = (z: number) => H / 2 + ((z - cz) / span) * H;
    ctx.fillStyle = '#070b11';
    ctx.fillRect(0, 0, W, H);
    if (frame.density) {
      const d = frame.density;
      for (let r = 0; r < d.rows; r++)
        for (let col = 0; col < d.cols; col++) {
          const v = d.values[r * d.cols + col] ?? 0;
          if (v <= 0.01) continue;
          ctx.fillStyle = `rgba(167,139,250,${Math.min(0.6, v / 2)})`;
          const x = sx(d.originX + col * d.cellSize);
          const z = sz(d.originZ + r * d.cellSize);
          ctx.fillRect(x, z, (d.cellSize / span) * W + 0.5, (d.cellSize / span) * H + 0.5);
        }
    }
    ctx.fillStyle = '#fbbf24';
    for (let i = 0; i < frame.vehicles.length; i += 3) ctx.fillRect(sx(frame.vehicles[i]!) - 1.5, sz(frame.vehicles[i + 1]!) - 1.5, 3, 3);
    ctx.fillStyle = '#c4b5fd';
    for (let i = 0; i < frame.pedestrians.length; i += 3) ctx.fillRect(sx(frame.pedestrians[i]!) - 0.75, sz(frame.pedestrians[i + 1]!) - 0.75, 1.5, 1.5);
    ctx.fillStyle = '#f472b6';
    for (const mv of frame.movers) ctx.fillRect(sx(mv.x) - 2.5, sz(mv.z) - 2.5, 5, 5);
    ctx.fillStyle = '#64748b';
    ctx.font = '10px ui-monospace, monospace';
    ctx.fillText(`${Math.round(span)} m`, 6, H - 6);
  }, [frame]);
  return <canvas ref={ref} width={360} height={360} className="w-full rounded bg-ink-950" />;
}

function History({ runs }: { runs: SimulationRun[] }) {
  if (!runs.length) return <EmptyState title="No runs yet" />;
  return (
    <div className="panel overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-left text-[11px] uppercase tracking-wider text-fog-500">
          <tr>
            <th className="px-3 py-2">Started</th>
            <th className="px-3 py-2">Status</th>
            <th className="px-3 py-2">Sim time</th>
            <th className="px-3 py-2">Trips</th>
            <th className="px-3 py-2">Avg speed</th>
            <th className="px-3 py-2">Mean PM2.5</th>
            <th className="px-3 py-2">By</th>
            <th className="px-3 py-2" />
          </tr>
        </thead>
        <tbody>
          {runs.map((r) => (
            <tr key={r.id} className="border-t border-ink-700">
              <td className="px-3 py-2 text-fog-300">{timeAgo(r.startedAt)}</td>
              <td className="px-3 py-2">
                <RunStatus status={r.status} />
              </td>
              <td className="readout px-3 py-2">{Math.round(r.simTimeSeconds / 60)} min</td>
              <td className="readout px-3 py-2">{fmt(r.summary?.['traffic.completedTrips'])}</td>
              <td className="readout px-3 py-2">{fmt(r.summary?.['traffic.avgSpeedKmh'], 1)}</td>
              <td className="readout px-3 py-2">{fmt(r.summary?.['env.meanPm25'], 1)}</td>
              <td className="px-3 py-2 text-fog-400">{r.startedBy?.name ?? '—'}</td>
              <td className="px-3 py-2 text-right">
                <Button size="sm" variant="ghost" onClick={() => download(`/runs/${r.id}/export`)} title="Export metrics CSV">
                  <Download className="h-3 w-3" /> CSV
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Compare({ runs }: { runs: SimulationRun[] }) {
  const [ids, setIds] = useState<string[]>([]);
  const [data, setData] = useState<Record<string, Record<string, [number, number][]>>>({});
  useEffect(() => {
    if (!ids.length && runs.length) setIds(runs.slice(0, 2).map((r) => r.id));
  }, [runs]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    for (const id of ids) {
      if (data[id]) continue;
      void get<{ series: Record<string, [number, number][]> }>(`/runs/${id}/metrics?maxPoints=300`).then((r) => setData((d) => ({ ...d, [id]: r.series })));
    }
  }, [ids]); // eslint-disable-line react-hooks/exhaustive-deps
  const label = useMemo(() => Object.fromEntries(runs.map((r, i) => [r.id, `Run ${runs.length - i} (${timeAgo(r.startedAt)})`])), [runs]);
  if (runs.length < 2) return <EmptyState icon={<GitCompare className="h-5 w-5" />} title="Need at least two finished runs">Change parameters (e.g. spawn rate) and run again to compare scenarios.</EmptyState>;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {runs.map((r) => (
          <label key={r.id} className={clsx('flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-xs', ids.includes(r.id) ? 'border-signal/50 text-signal' : 'border-ink-700 text-fog-300')}>
            <input type="checkbox" checked={ids.includes(r.id)} onChange={(e) => setIds(e.target.checked ? [...ids, r.id].slice(-4) : ids.filter((x) => x !== r.id))} />
            {label[r.id]}
          </label>
        ))}
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {CHARTS.map((c) => {
          const k = c.keys[0]!;
          const series: Series[] = ids.map((id, i) => ({ name: label[id] ?? id, color: SERIES_COLORS[i], points: data[id]?.[k] ?? [] })).filter((s) => s.points.length);
          if (!series.length) return null;
          return (
            <div key={c.title} className="panel p-3">
              <div className="label mb-1">{c.title.replace(/ & .*$/, '')}</div>
              <LineChart series={series} height={150} xFormat={fmtSimT} yFormat={c.fmt} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
