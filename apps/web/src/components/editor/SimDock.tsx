'use client';
import clsx from 'clsx';
import { ChevronDown, ChevronUp, Pause, Play, Plus, Square } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { errorMessage, get, post } from '@/lib/api';
import { realtime } from '@/lib/realtime';
import { useApi } from '@/lib/useApi';
import type { SimulationConfig, SimulationRun } from '@/lib/types';
import { Button, Select, toast } from '@/components/ui';
import { useEditor } from '@/stores/editor';
import { useSimView } from '@/stores/simView';

const SPEEDS = [1, 5, 20, 60, 300];

/** Bottom dock: start/steer simulation runs and watch them in the 3D viewport. */
export function SimDock({ envId }: { envId: string }) {
  const [open, setOpen] = useState(false);
  const configs = useApi<{ simulations: SimulationConfig[] }>(`/environments/${envId}/simulations`);
  const [configId, setConfigId] = useState('');
  const sim = useSimView();
  const canEdit = useEditor((s) => s.canEdit);
  const dirty = useEditor((s) => s.created.size + s.updated.size + s.deleted.size);
  const [busy, setBusy] = useState(false);
  const [timeScale, setTimeScale] = useState(1);

  const list = configs.data?.simulations ?? [];
  useEffect(() => {
    if (!configId && list[0]) setConfigId(list[0].id);
    // reattach to an active run (e.g. after a page reload)
    if (!sim.runId) {
      const active = list.find((c) => c.latestRun && (c.latestRun.status === 'RUNNING' || c.latestRun.status === 'PAUSED'));
      if (active?.latestRun) {
        setConfigId(active.id);
        sim.setRun(active.latestRun.id, active.latestRun.status);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [configs.data]);

  // subscribe to the live run
  useEffect(() => {
    if (!sim.runId || !realtime) return;
    const runId = sim.runId;
    void get<{ frame: import('@dt/shared').SimFrameDTO | null }>(`/runs/${runId}/frame`).then((r) => r.frame && useSimView.getState().setFrame(r.frame)).catch(() => undefined);
    return realtime.subscribe(`sim:${runId}`, (msg) => {
      if (msg.type === 'sim.frame') useSimView.getState().setFrame(msg.frame);
      else if (msg.type === 'sim.status') {
        useSimView.getState().setStatus(msg.status);
        if (msg.status !== 'RUNNING' && msg.status !== 'PAUSED') void configs.reload();
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sim.runId]);

  const live = sim.status === 'RUNNING' || sim.status === 'PAUSED';

  const start = async () => {
    if (!configId) return;
    if (dirty) toast.info('Unsaved edits are not included — simulations use the saved scene.');
    setBusy(true);
    try {
      const r = await post<{ run: SimulationRun; network: { nodes: number; edges: number }; world: { roads: number; zones: number } }>(`/simulations/${configId}/runs`);
      sim.setRun(r.run.id, 'RUNNING');
      const cfg = list.find((c) => c.id === configId);
      setTimeScale(cfg?.params.timeScale ?? 1);
      toast.success(`Run started · ${r.world.roads} roads → ${r.network.nodes} nodes, ${r.world.zones} walkable zones`);
      setOpen(true);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const control = async (action: 'pause' | 'resume' | 'stop' | 'speed', ts?: number) => {
    if (!sim.runId) return;
    setBusy(true);
    try {
      const r = await post<{ status: string }>(`/runs/${sim.runId}/control`, { action, timeScale: ts });
      if (r.status) sim.setStatus(r.status);
      if (action === 'speed' && ts) setTimeScale(ts);
      if (action === 'stop') void configs.reload();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const quickCreate = async () => {
    setBusy(true);
    try {
      const r = await post<{ simulation: SimulationConfig }>(`/environments/${envId}/simulations`, { name: 'Combined baseline', kind: 'COMBINED', params: {} });
      await configs.reload();
      setConfigId(r.simulation.id);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const m = sim.frame?.metrics ?? {};
  const clock = sim.frame ? fmtClock(sim.frame.clockHour) : '--:--';
  return (
    <div className="pointer-events-auto absolute bottom-3 left-1/2 z-10 w-[min(860px,calc(100%-24px))] -translate-x-1/2" data-testid="sim-dock">
      <div className="glass rounded-lg ring-1 ring-white/8">
        <div className="flex items-center gap-2 px-3 py-2">
          <span className="label">Simulation</span>
          {list.length ? (
            <Select value={configId} onChange={(e) => setConfigId(e.target.value)} disabled={live} className="h-7 w-48 text-xs" aria-label="Simulation configuration">
              {list.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} · {c.kind.toLowerCase()}
                </option>
              ))}
            </Select>
          ) : (
            canEdit && (
              <Button size="sm" variant="subtle" onClick={quickCreate} loading={busy}>
                <Plus className="h-3 w-3" /> Create baseline config
              </Button>
            )
          )}
          {!live && list.length > 0 && (
            <Button size="sm" variant="primary" onClick={start} loading={busy} disabled={!canEdit} title={canEdit ? 'Start run' : 'Editor role required'} data-testid="sim-start">
              <Play className="h-3 w-3" /> Run
            </Button>
          )}
          {live && (
            <>
              {sim.status === 'RUNNING' ? (
                <Button size="sm" onClick={() => control('pause')} disabled={busy || !canEdit}>
                  <Pause className="h-3 w-3" /> Pause
                </Button>
              ) : (
                <Button size="sm" variant="primary" onClick={() => control('resume')} disabled={busy || !canEdit}>
                  <Play className="h-3 w-3" /> Resume
                </Button>
              )}
              <Button size="sm" variant="danger" onClick={() => control('stop')} disabled={busy || !canEdit} data-testid="sim-stop">
                <Square className="h-3 w-3" /> Stop
              </Button>
              <div className="flex items-center gap-0.5 rounded-md bg-ink-800 p-0.5">
                {SPEEDS.map((sp) => (
                  <button key={sp} type="button" disabled={!canEdit} onClick={() => control('speed', sp)} className={clsx('readout rounded px-1.5 py-0.5 text-[10px]', timeScale === sp ? 'bg-signal/20 text-signal' : 'text-fog-400 hover:text-fog-100')}>
                    {sp}×
                  </button>
                ))}
              </div>
            </>
          )}
          <div className="ml-auto flex items-center gap-3">
            {sim.runId && (
              <span className="readout text-xs text-fog-200">
                <span className={clsx('mr-1.5 inline-block h-1.5 w-1.5 rounded-full', sim.status === 'RUNNING' ? 'pulse-dot bg-signal' : sim.status === 'PAUSED' ? 'bg-amber' : 'bg-fog-500')} />
                {clock} · t={Math.round(sim.frame?.simTime ?? 0)}s
              </span>
            )}
            <Link href={`/simulations?env=${envId}`} className="text-[11px] text-fog-400 hover:text-signal">
              Control panel →
            </Link>
            <button type="button" onClick={() => setOpen(!open)} className="text-fog-400 hover:text-fog-100" aria-label={open ? 'Collapse' : 'Expand'}>
              {open ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
            </button>
          </div>
        </div>
        {open && (
          <div className="grid grid-cols-[1fr_auto] gap-4 border-t border-white/5 px-3 py-2.5">
            <div className="grid grid-cols-4 gap-x-4 gap-y-1.5">
              <Metric label="Vehicles" v={m['traffic.vehicles']} />
              <Metric label="Avg speed" v={m['traffic.avgSpeedKmh']} unit="km/h" d={1} />
              <Metric label="Congestion" v={m['traffic.congestionIndex'] != null ? m['traffic.congestionIndex'] * 100 : undefined} unit="%" d={0} />
              <Metric label="Trips done" v={m['traffic.completedTrips']} />
              <Metric label="Pedestrians" v={m['ped.count']} />
              <Metric label="Max density" v={m['ped.maxDensity']} unit="p/m²" d={2} />
              <Metric label="Temperature" v={m['env.temperatureC']} unit="°C" d={1} />
              <Metric label="Mean PM2.5" v={m['env.meanPm25']} unit="µg/m³" d={1} />
            </div>
            <div className="flex flex-col gap-1 text-[11px]">
              <span className="label">Overlays</span>
              {(['vehicles', 'pedestrians', 'density', 'pollution'] as const).map((k) => (
                <label key={k} className="flex items-center gap-1.5 text-fog-300">
                  <input type="checkbox" checked={sim.overlays[k]} onChange={() => sim.toggle(k)} />
                  {k}
                </label>
              ))}
            </div>
            <p className="col-span-2 text-[10px] text-fog-500">
              Model outputs (IDM car-following, social-force pedestrians, grid advection–diffusion PM2.5) are illustrative and uncalibrated: they show relative effects of layout changes, not validated real-world predictions.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

function Metric({ label, v, unit, d = 0 }: { label: string; v: number | undefined; unit?: string; d?: number }) {
  return (
    <div>
      <div className="text-[10px] uppercase tracking-wider text-fog-500">{label}</div>
      <div className="readout text-sm text-fog-100">
        {v == null ? '—' : v.toFixed(d)}
        {unit && v != null && <span className="ml-1 text-[10px] text-fog-400">{unit}</span>}
      </div>
    </div>
  );
}

export function fmtClock(h: number) {
  const hh = Math.floor(((h % 24) + 24) % 24);
  const mm = Math.floor((h - Math.floor(h)) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}
