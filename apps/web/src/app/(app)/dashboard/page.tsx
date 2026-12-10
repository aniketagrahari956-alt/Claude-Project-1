'use client';
import { AlertTriangle, Boxes, Cpu, FolderKanban, Plus, Workflow } from 'lucide-react';
import Link from 'next/link';
import { PageHeader } from '@/components/AppShell';
import { BarList, LineChart } from '@/components/charts';
import { Badge, EmptyState, Spinner, Stat, StatusDot, timeAgo } from '@/components/ui';
import { useApi } from '@/lib/useApi';
import type { Project } from '@/lib/types';
import { useAuth } from '@/stores/auth';

interface Overview {
  projects: number;
  environments: number;
  objects: Record<string, number>;
  sensors: Record<string, number>;
  openAlerts: Record<string, number>;
  simulationRuns: Record<string, number>;
  activeSimulationsOnServer: number;
  readingsPerHour: { t: string; n: number }[];
  recentAlerts: { id: string; severity: string; message: string; createdAt: string; environment: { id: string; name: string } }[];
  recentRuns: { id: string; status: string; startedAt: string; simTimeSeconds: number; config: { name: string; kind: string; environmentId: string; environment: { name: string } } }[];
}

const sum = (r: Record<string, number> | undefined) => Object.values(r ?? {}).reduce((a, b) => a + b, 0);

export default function Dashboard() {
  const user = useAuth((s) => s.user);
  const { data: o, loading } = useApi<Overview>('/analytics/overview', { refreshMs: 15000 });
  const { data: projects } = useApi<{ projects: Project[] }>('/projects?limit=6');

  return (
    <div>
      <PageHeader
        title={`Welcome back, ${user?.name.split(' ')[0] ?? ''}`}
        subtitle="Portfolio overview across every twin you can access"
        actions={
          <Link href="/projects?new=1" className="flex h-9 items-center gap-1.5 rounded-md bg-signal px-3.5 text-sm font-medium text-ink-950">
            <Plus className="h-4 w-4" /> New project
          </Link>
        }
      />
      {loading && !o ? (
        <div className="p-10">
          <Spinner />
        </div>
      ) : o ? (
        <div className="space-y-6 p-8">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <Stat label="Projects" value={o.projects} sub={`${o.environments} environments`} />
            <Stat label="Scene objects" value={sum(o.objects).toLocaleString()} sub={`${o.objects.BUILDING ?? 0} buildings · ${o.objects.ROAD ?? 0} roads`} />
            <Stat label="Sensors online" value={`${o.sensors.ONLINE ?? 0}/${sum(o.sensors)}`} tone="signal" sub={`${o.sensors.OFFLINE ?? 0} offline`} />
            <Stat label="Open alerts" value={sum(o.openAlerts)} tone={(o.openAlerts.CRITICAL ?? 0) > 0 ? 'rose' : sum(o.openAlerts) ? 'amber' : undefined} sub={`${o.openAlerts.CRITICAL ?? 0} critical`} />
            <Stat label="Simulations" value={sum(o.simulationRuns)} tone="violet" sub={`${o.activeSimulationsOnServer} running on server`} />
          </div>

          <div className="grid gap-4 xl:grid-cols-3">
            <div className="panel p-5 xl:col-span-2">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <div className="label">Telemetry throughput</div>
                  <div className="text-sm text-fog-400">Sensor readings ingested per hour, last 24 h</div>
                </div>
              </div>
              <LineChart
                height={190}
                series={[{ name: 'readings/h', points: o.readingsPerHour.map((r) => [new Date(r.t).getTime(), r.n]) }]}
                xFormat={(v) => new Date(v).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                yFormat={(v) => v.toFixed(0)}
              />
            </div>
            <div className="panel p-5">
              <div className="label mb-3">Scene composition</div>
              {sum(o.objects) ? (
                <BarList items={Object.entries(o.objects).map(([label, value]) => ({ label: label.toLowerCase(), value }))} />
              ) : (
                <div className="text-sm text-fog-500">No objects yet.</div>
              )}
            </div>
          </div>

          <div className="grid gap-4 xl:grid-cols-3">
            <div className="panel p-5">
              <div className="mb-3 flex items-center gap-2">
                <FolderKanban className="h-4 w-4 text-signal" />
                <span className="label">Recent projects</span>
              </div>
              {projects?.projects.length ? (
                <ul className="divide-y divide-ink-700/60">
                  {projects.projects.map((p) => (
                    <li key={p.id}>
                      <Link href={`/projects/${p.id}`} className="flex items-center justify-between py-2.5 hover:text-signal">
                        <span className="truncate text-sm">{p.name}</span>
                        <Badge>{p.kind.toLowerCase()}</Badge>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState icon={<Boxes className="h-6 w-6" />} title="No projects yet" action={<Link className="text-sm text-signal" href="/projects?new=1">Create your first twin →</Link>} />
              )}
            </div>
            <div className="panel p-5">
              <div className="mb-3 flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-amber" />
                <span className="label">Latest alerts</span>
              </div>
              {o.recentAlerts.length ? (
                <ul className="space-y-2">
                  {o.recentAlerts.map((a) => (
                    <li key={a.id} className="text-sm">
                      <div className="flex items-center gap-2">
                        <Badge tone={a.severity === 'CRITICAL' ? 'rose' : a.severity === 'WARNING' ? 'amber' : 'sky'}>{a.severity}</Badge>
                        <span className="text-xs text-fog-500">{timeAgo(a.createdAt)}</span>
                      </div>
                      <Link href={`/monitoring?env=${a.environment.id}`} className="mt-0.5 block truncate text-fog-300 hover:text-fog-100">
                        {a.message}
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="text-sm text-fog-500">No alerts. Thresholds are configured per sensor.</div>
              )}
            </div>
            <div className="panel p-5">
              <div className="mb-3 flex items-center gap-2">
                <Workflow className="h-4 w-4 text-violet" />
                <span className="label">Simulation activity</span>
              </div>
              {o.recentRuns.length ? (
                <ul className="space-y-2.5">
                  {o.recentRuns.map((r) => (
                    <li key={r.id}>
                      <Link href={`/simulations?env=${r.config.environmentId}&run=${r.id}`} className="block hover:text-signal">
                        <div className="flex items-center gap-2 text-sm">
                          <StatusDot status={r.status} />
                          <span className="truncate">{r.config.name}</span>
                          <span className="ml-auto text-xs text-fog-500">{timeAgo(r.startedAt)}</span>
                        </div>
                        <div className="readout pl-3.5 text-xs text-fog-500">
                          {r.config.kind.toLowerCase()} · {Math.round(r.simTimeSeconds)} s simulated · {r.config.environment.name}
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="flex items-center gap-2 text-sm text-fog-500">
                  <Cpu className="h-4 w-4" /> No runs yet.
                </div>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
