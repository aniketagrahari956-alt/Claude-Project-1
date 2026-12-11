'use client';
import { FileJson, FileSpreadsheet } from 'lucide-react';
import { useSearchParams, useRouter } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { download } from '@/lib/api';
import { useApi } from '@/lib/useApi';
import type { Project } from '@/lib/types';
import { PageHeader } from '@/components/AppShell';
import { BarList, Gauge, LineChart, SERIES_COLORS } from '@/components/charts';
import { Badge, Button, EmptyState, Select, Spinner, Stat, timeAgo } from '@/components/ui';

interface Analytics {
  generatedAt: string;
  windowHours: number;
  environments: { id: string; name: string; objects: number; sensors: number; layers: number }[];
  objects: Record<string, number>;
  buildings: { count: number; totalFloors: number; avgHeight: number; maxHeight: number; occupancyCapacity: number };
  sensors: { total: number; onlineRatio: number | null; bySource: Record<string, number>; byStatus: Record<string, number>; list: { id: string; name: string; type: string; unit: string; status: string; source: string; lastValue: number | null; lastSeenAt: string | null }[] };
  environmentalMetrics: { type: string; unit: string; avg: number; min: number; max: number; readings: number; flagged: number }[];
  trends: Record<string, { t: string; avg: number }[]>;
  alerts: Record<string, number>;
  simulations: { id: string; name: string; kind: string; status: string; startedAt: string; simTimeSeconds: number; summary: Record<string, number> | null }[];
}

const WINDOWS = [
  { h: 24, label: 'Last 24 h' },
  { h: 168, label: 'Last 7 days' },
  { h: 720, label: 'Last 30 days' },
];

export default function AnalyticsPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <AnalyticsScreen />
    </Suspense>
  );
}

function AnalyticsScreen() {
  const params = useSearchParams();
  const router = useRouter();
  const projects = useApi<{ projects: Project[] }>('/projects?limit=100');
  const [pid, setPid] = useState(params.get('project') ?? '');
  const [hours, setHours] = useState(24);
  useEffect(() => {
    if (!pid && projects.data?.projects[0]) setPid(projects.data.projects[0].id);
  }, [pid, projects.data]);
  const a = useApi<Analytics>(pid ? `/analytics/projects/${pid}?hours=${hours}` : null, { refreshMs: 60_000 });
  const d = a.data;
  const fmtT = (v: number) => {
    const dt = new Date(v);
    return hours > 48 ? `${dt.getMonth() + 1}/${dt.getDate()}` : `${String(dt.getHours()).padStart(2, '0')}:00`;
  };

  return (
    <div className="min-h-screen">
      <PageHeader
        title="Analytics"
        subtitle="Environment composition, sensor health, environmental metrics, trends and simulation outcomes."
        actions={
          <>
            <Select value={pid} onChange={(e) => { setPid(e.target.value); router.replace(`/analytics?project=${e.target.value}`); }} className="h-8 w-52 text-xs" aria-label="Project">
              {projects.data?.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
            <Select value={String(hours)} onChange={(e) => setHours(Number(e.target.value))} className="h-8 w-36 text-xs" aria-label="Window">
              {WINDOWS.map((w) => (
                <option key={w.h} value={w.h}>
                  {w.label}
                </option>
              ))}
            </Select>
            <Button size="sm" disabled={!pid} onClick={() => download(`/analytics/projects/${pid}/report?format=csv&hours=${hours}`)} data-testid="report-csv">
              <FileSpreadsheet className="h-3.5 w-3.5" /> CSV
            </Button>
            <Button size="sm" disabled={!pid} onClick={() => download(`/analytics/projects/${pid}/report?format=json&hours=${hours}`)}>
              <FileJson className="h-3.5 w-3.5" /> JSON
            </Button>
          </>
        }
      />
      {projects.data && projects.data.projects.length === 0 && (
        <div className="p-8">
          <EmptyState title="No projects yet">Create a project to see analytics.</EmptyState>
        </div>
      )}
      {a.loading && !d && <div className="p-8"><Spinner /></div>}
      {d && (
        <div className="space-y-6 p-6" data-testid="analytics">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <Stat label="Environments" value={d.environments.length} />
            <Stat label="Scene objects" value={Object.values(d.objects).reduce((s, v) => s + v, 0).toLocaleString()} />
            <Stat label="Buildings" value={d.buildings.count.toLocaleString()} sub={`${d.buildings.totalFloors.toLocaleString()} floors`} />
            <Stat label="Occupancy capacity" value={d.buildings.occupancyCapacity.toLocaleString()} sub="people (declared)" />
            <Stat label="Sensors" value={d.sensors.total} sub={d.sensors.onlineRatio == null ? 'none registered' : `${Math.round(d.sensors.onlineRatio * 100)}% online`} tone="signal" />
            <Stat label="Alerts in window" value={Object.values(d.alerts).reduce((s, v) => s + v, 0)} sub={Object.entries(d.alerts).map(([k, v]) => `${v} ${k.toLowerCase()}`).join(' · ') || 'none'} tone={d.alerts.CRITICAL ? 'rose' : undefined} />
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <div className="panel p-4">
              <div className="label mb-3">Objects by type</div>
              {Object.keys(d.objects).length ? <BarList items={Object.entries(d.objects).sort((x, y) => y[1] - x[1]).map(([k, v]) => ({ label: k.toLowerCase(), value: v }))} /> : <p className="text-xs text-fog-500">No objects.</p>}
            </div>
            <div className="panel p-4">
              <div className="label mb-3">Building stock</div>
              <dl className="grid grid-cols-2 gap-y-2 text-sm">
                <dt className="text-fog-400">Average height</dt>
                <dd className="readout text-right">{d.buildings.avgHeight} m</dd>
                <dt className="text-fog-400">Tallest</dt>
                <dd className="readout text-right">{d.buildings.maxHeight} m</dd>
                <dt className="text-fog-400">Total floors</dt>
                <dd className="readout text-right">{d.buildings.totalFloors.toLocaleString()}</dd>
                <dt className="text-fog-400">Avg floors / building</dt>
                <dd className="readout text-right">{d.buildings.count ? (d.buildings.totalFloors / d.buildings.count).toFixed(1) : '—'}</dd>
              </dl>
            </div>
            <div className="panel p-4">
              <div className="label mb-3">Sensor health</div>
              <div className="flex items-center gap-6">
                <Gauge value={d.sensors.onlineRatio ?? 0} label="online" />
                <div className="space-y-1 text-xs">
                  {Object.entries(d.sensors.byStatus).map(([k, v]) => (
                    <div key={k} className="flex justify-between gap-6">
                      <span className="text-fog-400">{k.toLowerCase()}</span>
                      <span className="readout">{v}</span>
                    </div>
                  ))}
                  <div className="border-t border-ink-700 pt-1" />
                  {Object.entries(d.sensors.bySource).map(([k, v]) => (
                    <div key={k} className="flex justify-between gap-6">
                      <span className="text-fog-400">{k.toLowerCase()}</span>
                      <span className="readout">{v}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <div className="panel overflow-x-auto p-4">
            <div className="label mb-3">Environmental metrics ({WINDOWS.find((w) => w.h === hours)?.label.toLowerCase()})</div>
            {d.environmentalMetrics.length === 0 ? (
              <p className="text-xs text-fog-500">No sensor readings in this window.</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="text-left text-[11px] uppercase tracking-wider text-fog-500">
                  <tr>
                    <th className="py-1.5">Metric</th>
                    <th className="py-1.5 text-right">Average</th>
                    <th className="py-1.5 text-right">Min</th>
                    <th className="py-1.5 text-right">Max</th>
                    <th className="py-1.5 text-right">Readings</th>
                    <th className="py-1.5 text-right">Flagged</th>
                  </tr>
                </thead>
                <tbody>
                  {d.environmentalMetrics.map((m) => (
                    <tr key={m.type} className="border-t border-ink-700">
                      <td className="py-1.5">
                        {m.type.replace('_', ' ').toLowerCase()} <span className="text-fog-500">({m.unit})</span>
                      </td>
                      <td className="readout py-1.5 text-right">{m.avg}</td>
                      <td className="readout py-1.5 text-right">{m.min.toFixed(2)}</td>
                      <td className="readout py-1.5 text-right">{m.max.toFixed(2)}</td>
                      <td className="readout py-1.5 text-right">{m.readings.toLocaleString()}</td>
                      <td className="readout py-1.5 text-right">{m.flagged ? <Badge tone="amber">{m.flagged}</Badge> : 0}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {Object.keys(d.trends).length > 0 && (
            <div className="grid gap-4 md:grid-cols-2">
              {Object.entries(d.trends).map(([type, pts], i) => (
                <div key={type} className="panel p-4">
                  <div className="label mb-2">{type.replace('_', ' ').toLowerCase()} — hourly average</div>
                  <LineChart series={[{ name: type.toLowerCase(), color: SERIES_COLORS[i % SERIES_COLORS.length], points: pts.map((p) => [Date.parse(p.t), p.avg]) }]} height={150} xFormat={fmtT} />
                </div>
              ))}
            </div>
          )}

          <div className="panel overflow-x-auto p-4">
            <div className="label mb-3">Recent simulation runs</div>
            {d.simulations.length === 0 ? (
              <p className="text-xs text-fog-500">No simulation runs yet.</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="text-left text-[11px] uppercase tracking-wider text-fog-500">
                  <tr>
                    <th className="py-1.5">Configuration</th>
                    <th className="py-1.5">Status</th>
                    <th className="py-1.5">Started</th>
                    <th className="py-1.5 text-right">Sim time</th>
                    <th className="py-1.5 text-right">Trips</th>
                    <th className="py-1.5 text-right">Avg speed</th>
                    <th className="py-1.5 text-right">Peak ped density</th>
                    <th className="py-1.5 text-right">Mean PM2.5</th>
                  </tr>
                </thead>
                <tbody>
                  {d.simulations.map((r) => (
                    <tr key={r.id} className="border-t border-ink-700">
                      <td className="py-1.5">
                        {r.name} <span className="text-fog-500">({r.kind.toLowerCase()})</span>
                      </td>
                      <td className="py-1.5">
                        <Badge>{r.status.toLowerCase()}</Badge>
                      </td>
                      <td className="py-1.5 text-fog-400">{timeAgo(r.startedAt)}</td>
                      <td className="readout py-1.5 text-right">{Math.round(r.simTimeSeconds / 60)} min</td>
                      <td className="readout py-1.5 text-right">{r.summary?.['traffic.completedTrips'] ?? '—'}</td>
                      <td className="readout py-1.5 text-right">{r.summary?.['traffic.avgSpeedKmh']?.toFixed(1) ?? '—'}</td>
                      <td className="readout py-1.5 text-right">{r.summary?.['ped.maxDensity']?.toFixed(2) ?? '—'}</td>
                      <td className="readout py-1.5 text-right">{r.summary?.['env.meanPm25']?.toFixed(1) ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <p className="text-[11px] text-fog-500">Generated {new Date(d.generatedAt).toLocaleString()}. Metrics from simulated sensors and simulation runs are synthetic/model outputs and are labelled as such in exports.</p>
        </div>
      )}
    </div>
  );
}
