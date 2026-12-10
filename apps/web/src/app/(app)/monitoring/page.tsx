'use client';
import { SENSOR_TYPES, SENSOR_UNITS, type SensorType } from '@dt/shared';
import clsx from 'clsx';
import { BellRing, Check, CheckCheck, Copy, KeyRound, Plus, Radio, Trash2, Wrench } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { del, errorMessage, get, patch, post } from '@/lib/api';
import { realtime } from '@/lib/realtime';
import { useApi } from '@/lib/useApi';
import type { Alert, SceneObject, Sensor } from '@/lib/types';
import { PageHeader } from '@/components/AppShell';
import { LineChart, Sparkline, type Series } from '@/components/charts';
import { EnvPicker, useEnvContext, useEnvParam } from '@/components/EnvPicker';
import { Badge, Button, EmptyState, Field, Input, Modal, NumberInput, Select, Spinner, Stat, StatusDot, timeAgo, toast } from '@/components/ui';

const RANGES = [
  { id: '1h', label: '1 h', ms: 3600e3, bucket: 0 },
  { id: '24h', label: '24 h', ms: 24 * 3600e3, bucket: 300 },
  { id: '7d', label: '7 d', ms: 7 * 24 * 3600e3, bucket: 3600 },
] as const;

const typeLabel = (t: string) => t.replace('_', ' ').toLowerCase();

export default function MonitoringPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <MonitoringScreen />
    </Suspense>
  );
}

function MonitoringScreen() {
  const { envId, setEnvId } = useEnvParam();
  const params = useSearchParams();
  const { ctx } = useEnvContext(envId);
  const sensors = useApi<{ sensors: Sensor[] }>(envId ? `/environments/${envId}/sensors` : null);
  const alerts = useApi<{ alerts: Alert[] }>(envId ? `/environments/${envId}/alerts?open=true&limit=100` : null);
  const [selected, setSelected] = useState<string | null>(params.get('sensor'));
  const [filter, setFilter] = useState<{ type: string; status: string }>({ type: '', status: '' });
  const [createOpen, setCreateOpen] = useState(false);
  const recent = useRef<Record<string, number[]>>({});
  const [, force] = useState(0);
  const canWrite = ctx ? (ctx.myRole === 'OWNER' || ctx.myRole === 'EDITOR') && !ctx.project.archived : false;

  // live readings + alerts over WebSocket
  useEffect(() => {
    if (!envId || !realtime) return;
    recent.current = {};
    const offR = realtime.subscribe(`env:${envId}:sensors`, (msg) => {
      if (msg.type !== 'sensor.reading') return;
      sensors.setData((cur) => {
        if (!cur) return cur;
        const by = new Map(msg.readings.map((r) => [r.sensorId, r]));
        return { sensors: cur.sensors.map((s) => (by.has(s.id) ? { ...s, lastValue: by.get(s.id)!.value, lastSeenAt: by.get(s.id)!.ts, status: by.get(s.id)!.status as Sensor['status'] } : s)) };
      });
      for (const r of msg.readings) {
        const a = (recent.current[r.sensorId] ??= []);
        a.push(r.value);
        if (a.length > 60) a.shift();
      }
      window.dispatchEvent(new CustomEvent('dt:reading', { detail: msg.readings }));
      force((x) => x + 1);
    });
    const offA = realtime.subscribe(`env:${envId}:alerts`, (msg) => {
      if (msg.type !== 'alert') return;
      const a = msg.alert as Alert;
      alerts.setData((cur) => ({ alerts: [a, ...(cur?.alerts ?? []).filter((x) => x.id !== a.id)] }));
      if (a.severity === 'CRITICAL') toast.error(a.message);
      else if (a.severity === 'WARNING') toast.warning(a.message);
    });
    return () => {
      offR();
      offA();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [envId]);

  const list = useMemo(
    () => (sensors.data?.sensors ?? []).filter((s) => (!filter.type || s.type === filter.type) && (!filter.status || s.status === filter.status)),
    [sensors.data, filter],
  );
  const all = sensors.data?.sensors ?? [];
  const sel = all.find((s) => s.id === selected) ?? null;
  useEffect(() => {
    if (!selected && all[0]) setSelected(all[0].id);
  }, [all, selected]);

  const ackAll = async () => {
    try {
      const r = await post<{ acknowledged: number }>(`/environments/${envId}/alerts/ack-all`);
      toast.success(`${r.acknowledged} alerts acknowledged`);
      void alerts.reload(true);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const ack = async (id: string) => {
    try {
      await post(`/alerts/${id}/ack`);
      alerts.setData((cur) => ({ alerts: (cur?.alerts ?? []).filter((a) => a.id !== id) }));
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const count = (st: string) => all.filter((s) => s.status === st).length;
  const openAlerts = alerts.data?.alerts ?? [];
  return (
    <div className="flex min-h-screen flex-col">
      <PageHeader
        title="Monitoring"
        subtitle="Sensor registry, live readings, history and alerts."
        actions={
          <>
            <EnvPicker envId={envId} onChange={(id) => { setSelected(null); setEnvId(id); }} projectId={ctx?.project.id} />
            {canWrite && (
              <Button size="sm" variant="primary" onClick={() => setCreateOpen(true)} data-testid="sensor-new">
                <Plus className="h-3.5 w-3.5" /> Register sensor
              </Button>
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
        <div className="space-y-5 p-6">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <Stat label="Sensors" value={all.length} sub={`${all.filter((s) => s.source === 'SIMULATED').length} simulated · ${all.filter((s) => s.source === 'EXTERNAL').length} external`} />
            <Stat label="Online" value={count('ONLINE')} tone="signal" />
            <Stat label="Degraded" value={count('DEGRADED')} tone={count('DEGRADED') ? 'amber' : undefined} />
            <Stat label="Offline" value={count('OFFLINE')} tone={count('OFFLINE') ? 'rose' : undefined} />
            <Stat label="Open alerts" value={openAlerts.length} tone={openAlerts.some((a) => a.severity === 'CRITICAL') ? 'rose' : openAlerts.length ? 'amber' : undefined} />
          </div>
          <div className="rounded-md border border-sky/30 bg-sky/5 px-3 py-2 text-xs text-fog-300">
            <b className="text-sky">Data sources.</b> “Simulated” sensors produce synthetic readings on the server (diurnal patterns + noise + occasional faults) so the platform can be exercised without hardware. “External” sensors receive real data from your devices via the ingestion API with a per-sensor key. Both use the same storage, alerting and dashboards.
          </div>
          <div className="grid gap-5 xl:grid-cols-[340px_minmax(0,1fr)_320px]">
            <div className="panel flex max-h-[720px] flex-col">
              <div className="flex gap-2 border-b border-ink-700 p-2">
                <Select value={filter.type} onChange={(e) => setFilter({ ...filter, type: e.target.value })} className="h-7 text-xs" aria-label="Filter type">
                  <option value="">All types</option>
                  {SENSOR_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {typeLabel(t)}
                    </option>
                  ))}
                </Select>
                <Select value={filter.status} onChange={(e) => setFilter({ ...filter, status: e.target.value })} className="h-7 text-xs" aria-label="Filter status">
                  <option value="">All statuses</option>
                  {['ONLINE', 'DEGRADED', 'OFFLINE', 'MAINTENANCE'].map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </Select>
              </div>
              <ul className="min-h-0 flex-1 overflow-y-auto" data-testid="sensor-list">
                {list.length === 0 && <li className="p-4 text-xs text-fog-400">{all.length ? 'No sensors match the filter.' : 'No sensors registered yet.'}</li>}
                {list.map((s) => (
                  <li key={s.id}>
                    <button type="button" onClick={() => setSelected(s.id)} className={clsx('flex w-full items-center gap-3 border-b border-ink-800 px-3 py-2 text-left', selected === s.id ? 'bg-signal/8' : 'hover:bg-ink-800/60')}>
                      <StatusDot status={s.status} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm text-fog-100">{s.name}</div>
                        <div className="text-[11px] text-fog-500">
                          {typeLabel(s.type)} · {s.source === 'SIMULATED' ? 'simulated' : 'external'}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="readout text-sm text-fog-100">
                          {s.lastValue == null ? '—' : s.lastValue.toFixed(1)} <span className="text-[10px] text-fog-500">{s.unit}</span>
                        </div>
                        {(recent.current[s.id]?.length ?? 0) > 1 && <Sparkline values={recent.current[s.id]!} width={70} height={16} />}
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
            <div className="min-w-0">{sel ? <SensorDetail key={sel.id} sensor={sel} canWrite={canWrite} onChanged={() => sensors.reload(true)} onDeleted={() => { setSelected(null); void sensors.reload(true); }} /> : <EmptyState icon={<Radio className="h-5 w-5" />} title="Select a sensor" />}</div>
            <div className="panel flex max-h-[720px] flex-col">
              <div className="flex items-center justify-between border-b border-ink-700 p-3">
                <span className="label flex items-center gap-1.5">
                  <BellRing className="h-3 w-3" /> Open alerts
                </span>
                {canWrite && openAlerts.length > 0 && (
                  <Button size="sm" variant="ghost" onClick={ackAll}>
                    <CheckCheck className="h-3 w-3" /> Ack all
                  </Button>
                )}
              </div>
              <ul className="min-h-0 flex-1 overflow-y-auto" data-testid="alerts">
                {openAlerts.length === 0 && <li className="p-4 text-xs text-fog-400">No open alerts.</li>}
                {openAlerts.map((a) => (
                  <li key={a.id} className="border-b border-ink-800 p-3">
                    <div className="flex items-start gap-2">
                      <Badge tone={a.severity === 'CRITICAL' ? 'rose' : a.severity === 'WARNING' ? 'amber' : 'sky'}>{a.severity.toLowerCase()}</Badge>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs text-fog-100">{a.message}</p>
                        <p className="mt-0.5 text-[10px] text-fog-500">{timeAgo(a.createdAt)}</p>
                      </div>
                      {canWrite && (
                        <button type="button" title="Acknowledge" onClick={() => ack(a.id)} className="text-fog-400 hover:text-signal">
                          <Check className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}
      {ctx && <CreateSensorModal open={createOpen} onClose={() => setCreateOpen(false)} envId={ctx.environment.id} onCreated={async (s) => { await sensors.reload(true); setSelected(s.id); }} />}
    </div>
  );
}

function SensorDetail({ sensor, canWrite, onChanged, onDeleted }: { sensor: Sensor; canWrite: boolean; onChanged: () => void; onDeleted: () => void }) {
  const [range, setRange] = useState<(typeof RANGES)[number]>(RANGES[1]);
  const [series, setSeries] = useState<Series[]>([]);
  const [loading, setLoading] = useState(true);
  const [key, setKey] = useState<string | null>(null);
  const raw = useRef<[number, number][]>([]);
  const [tick, setTick] = useState(0);
  const lastRefetch = useRef(0);
  const loadedKey = useRef('');

  useEffect(() => {
    let alive = true;
    // spinner only for a new sensor/range, not for live refreshes
    const viewKey = `${sensor.id}:${range.id}`;
    if (loadedKey.current !== viewKey) setLoading(true);
    loadedKey.current = viewKey;
    const from = new Date(Date.now() - range.ms).toISOString();
    get<{ bucket: number; readings?: { ts: string; value: number }[]; series?: { ts: string; avg: number; min: number; max: number }[] }>(`/sensors/${sensor.id}/readings?from=${from}&bucket=${range.bucket}&limit=5000`)
      .then((r) => {
        if (!alive) return;
        if (r.series) {
          setSeries([{ name: 'avg', points: r.series.map((p) => [Date.parse(p.ts), p.avg]), band: r.series.map((p) => [Date.parse(p.ts), p.min, p.max]) }]);
          raw.current = [];
        } else {
          raw.current = (r.readings ?? []).map((p) => [Date.parse(p.ts), p.value]);
          setSeries([{ name: 'value', points: [...raw.current] }]);
        }
      })
      .catch((e) => toast.error(errorMessage(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [sensor.id, range, tick]);

  // live readings: append in raw mode, refetch aggregated buckets at most every 20 s
  useEffect(() => {
    const h = (e: Event) => {
      const rs = (e as CustomEvent<{ sensorId: string; value: number; ts: string }[]>).detail.filter((r) => r.sensorId === sensor.id);
      if (!rs.length) return;
      if (range.bucket !== 0) {
        if (Date.now() - lastRefetch.current > 20_000) {
          lastRefetch.current = Date.now();
          setTick((t) => t + 1);
        }
        return;
      }
      for (const r of rs) raw.current.push([Date.parse(r.ts), r.value]);
      const cutoff = Date.now() - range.ms;
      raw.current = raw.current.filter((p) => p[0] >= cutoff);
      setSeries([{ name: 'value', points: [...raw.current] }]);
    };
    window.addEventListener('dt:reading', h);
    return () => window.removeEventListener('dt:reading', h);
  }, [sensor.id, range]);

  const save = async (body: Record<string, unknown>) => {
    try {
      await patch(`/sensors/${sensor.id}`, body);
      toast.success('Sensor updated');
      onChanged();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const rotate = async () => {
    if (!confirm('Rotate the ingestion key? Devices using the old key will stop being accepted.')) return;
    try {
      const r = await post<{ apiKey: string }>(`/sensors/${sensor.id}/rotate-key`);
      setKey(r.apiKey);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const remove = async () => {
    if (!confirm(`Delete sensor "${sensor.name}" and all of its readings?`)) return;
    try {
      await del(`/sensors/${sensor.id}`);
      toast.success('Sensor deleted');
      onDeleted();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const thresholds = [
    ...(sensor.thresholdHigh != null ? [{ value: sensor.thresholdHigh, label: `high ${sensor.thresholdHigh}`, color: '#fb7185' }] : []),
    ...(sensor.thresholdLow != null ? [{ value: sensor.thresholdLow, label: `low ${sensor.thresholdLow}`, color: '#38bdf8' }] : []),
  ];
  const fmtT = (v: number) => {
    const d = new Date(v);
    return range.ms > 2 * 86400e3 ? `${d.getMonth() + 1}/${d.getDate()}` : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };
  return (
    <div className="space-y-4" data-testid="sensor-detail">
      <div className="panel p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <StatusDot status={sensor.status} />
              <h2 className="text-lg font-semibold">{sensor.name}</h2>
              <Badge tone={sensor.source === 'SIMULATED' ? 'violet' : 'sky'}>{sensor.source === 'SIMULATED' ? 'simulated data' : 'external device'}</Badge>
            </div>
            <p className="mt-1 text-xs text-fog-400">
              {typeLabel(sensor.type)} · every {sensor.intervalSeconds}s · last seen {timeAgo(sensor.lastSeenAt)} · position ({sensor.position.map((v) => v.toFixed(0)).join(', ')}) m
            </p>
          </div>
          <div className="text-right">
            <div className="readout text-3xl font-semibold text-fog-100" data-testid="sensor-value">
              {sensor.lastValue == null ? '—' : sensor.lastValue.toFixed(2)}
              <span className="ml-1 text-sm text-fog-400">{sensor.unit}</span>
            </div>
            <div className="text-[11px] text-fog-500">{sensor.status.toLowerCase()}</div>
          </div>
        </div>
      </div>
      <div className="panel p-4">
        <div className="mb-2 flex items-center justify-between">
          <span className="label">History {range.bucket ? `(${range.bucket / 60}-min avg with min/max band)` : '(raw, live)'}</span>
          <div className="flex gap-1">
            {RANGES.map((r) => (
              <button key={r.id} type="button" onClick={() => setRange(r)} className={clsx('rounded px-2 py-0.5 text-xs', range.id === r.id ? 'bg-signal/15 text-signal' : 'text-fog-400 hover:text-fog-100')}>
                {r.label}
              </button>
            ))}
          </div>
        </div>
        {loading ? <Spinner /> : series[0]?.points.length ? <LineChart series={series} height={220} xFormat={fmtT} thresholds={thresholds} /> : <p className="py-10 text-center text-xs text-fog-500">No readings in this window.{sensor.source === 'EXTERNAL' ? ' Send data to the ingestion API to see it here.' : ''}</p>}
      </div>
      {canWrite && (
        <div className="panel grid gap-4 p-4 md:grid-cols-2">
          <div className="space-y-3">
            <div className="label">Thresholds & sampling</div>
            <div className="grid grid-cols-3 gap-2">
              <Field label={`Low (${sensor.unit})`}>
                <NumberInput value={sensor.thresholdLow ?? NaN} onCommit={(v) => save({ thresholdLow: v })} />
              </Field>
              <Field label={`High (${sensor.unit})`}>
                <NumberInput value={sensor.thresholdHigh ?? NaN} onCommit={(v) => save({ thresholdHigh: v })} />
              </Field>
              <Field label="Interval (s)">
                <NumberInput value={sensor.intervalSeconds} min={1} max={3600} onCommit={(v) => save({ intervalSeconds: Math.round(v) })} />
              </Field>
            </div>
            <div className="flex gap-2">
              {(sensor.thresholdLow != null || sensor.thresholdHigh != null) && (
                <Button size="sm" variant="ghost" onClick={() => save({ thresholdLow: null, thresholdHigh: null })}>
                  Clear thresholds
                </Button>
              )}
            </div>
          </div>
          <div className="space-y-3">
            <div className="label">Operations</div>
            <div className="flex flex-wrap gap-2">
              {sensor.status === 'MAINTENANCE' ? (
                <Button size="sm" onClick={() => save({ status: 'ONLINE' })}>
                  <Wrench className="h-3 w-3" /> End maintenance
                </Button>
              ) : (
                <Button size="sm" onClick={() => save({ status: 'MAINTENANCE' })} title="Suppresses alerts and pauses simulated readings">
                  <Wrench className="h-3 w-3" /> Maintenance mode
                </Button>
              )}
              {sensor.source === 'EXTERNAL' && (
                <Button size="sm" onClick={rotate}>
                  <KeyRound className="h-3 w-3" /> Rotate key
                </Button>
              )}
              <Button size="sm" variant="danger" onClick={remove}>
                <Trash2 className="h-3 w-3" /> Delete
              </Button>
            </div>
          </div>
        </div>
      )}
      {sensor.source === 'EXTERNAL' && <IngestHelp sensor={sensor} />}
      <KeyModal apiKey={key} onClose={() => setKey(null)} />
    </div>
  );
}

function IngestHelp({ sensor }: { sensor: Sensor }) {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return (
    <div className="panel p-4 text-xs">
      <div className="label mb-2">Device ingestion</div>
      <p className="mb-2 text-fog-400">POST readings with the sensor&apos;s key (shown once on creation or rotation). Up to 500 readings per request; timestamps optional (default: now), accepted within the last 7 days.</p>
      <pre className="overflow-x-auto rounded bg-ink-950 p-3 text-[11px] text-fog-200">{`curl -X POST ${origin}/api/ingest/readings \\
  -H "Content-Type: application/json" \\
  -H "X-Sensor-Key: dtk_…" \\
  -d '{"readings":[{"value":21.4},{"value":21.6,"ts":"${new Date().toISOString()}"}]}'`}</pre>
      <p className="mt-2 text-fog-500">Sensor id: <span className="readout">{sensor.id}</span>. The sensor shows OFFLINE until data arrives and goes OFFLINE again after 3 missed intervals.</p>
    </div>
  );
}

function KeyModal({ apiKey, onClose }: { apiKey: string | null; onClose: () => void }) {
  return (
    <Modal open={!!apiKey} onClose={onClose} title="Sensor ingestion key">
      <p className="mb-3 text-sm text-fog-300">Copy this key now — it is stored only as a hash and cannot be shown again.</p>
      <div className="flex items-center gap-2 rounded bg-ink-950 p-3">
        <code className="readout flex-1 break-all text-xs text-signal" data-testid="api-key">
          {apiKey}
        </code>
        <Button size="sm" onClick={() => apiKey && navigator.clipboard?.writeText(apiKey).then(() => toast.success('Copied'))}>
          <Copy className="h-3 w-3" />
        </Button>
      </div>
      <div className="mt-4 flex justify-end">
        <Button variant="primary" onClick={onClose}>
          Done
        </Button>
      </div>
    </Modal>
  );
}

function CreateSensorModal({ open, onClose, envId, onCreated }: { open: boolean; onClose: () => void; envId: string; onCreated: (s: Sensor) => Promise<void> }) {
  const [name, setName] = useState('');
  const [type, setType] = useState<SensorType>('TEMPERATURE');
  const [source, setSource] = useState<'SIMULATED' | 'EXTERNAL'>('SIMULATED');
  const [pos, setPos] = useState<[number, number, number]>([0, 3, 0]);
  const [objectId, setObjectId] = useState('');
  const [low, setLow] = useState<number>(NaN);
  const [high, setHigh] = useState<number>(NaN);
  const [interval, setInterval_] = useState(10);
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState<string | null>(null);
  const [objects, setObjects] = useState<SceneObject[]>([]);

  useEffect(() => {
    if (!open) return;
    get<{ objects: SceneObject[] }>(`/environments/${envId}/objects?type=BUILDING&limit=500`)
      .then((r) => setObjects(r.objects))
      .catch(() => setObjects([]));
  }, [open, envId]);

  const submit = async () => {
    setBusy(true);
    try {
      const o = objects.find((x) => x.id === objectId);
      const position: [number, number, number] = o ? [o.position[0], (o.building?.height ?? 10) + 1, o.position[2]] : pos;
      const r = await post<{ sensor: Sensor; apiKey: string | null }>(`/environments/${envId}/sensors`, {
        name: name.trim() || `${typeLabel(type)} sensor`,
        type,
        source,
        position,
        objectId: o ? o.id : null,
        intervalSeconds: interval,
        thresholdLow: Number.isFinite(low) ? low : null,
        thresholdHigh: Number.isFinite(high) ? high : null,
      });
      await onCreated(r.sensor);
      toast.success(source === 'SIMULATED' ? 'Sensor registered with 24 h of synthetic history' : 'External sensor registered');
      if (r.apiKey) setKey(r.apiKey);
      else onClose();
      setName('');
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Modal open={open && !key} onClose={onClose} title="Register sensor" wide>
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Name">
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Library roof temperature" data-testid="sensor-name" />
          </Field>
          <Field label="Type" hint={`Unit: ${SENSOR_UNITS[type]}`}>
            <Select value={type} onChange={(e) => setType(e.target.value as SensorType)} data-testid="sensor-type">
              {SENSOR_TYPES.map((t) => (
                <option key={t} value={t}>
                  {typeLabel(t)}
                </option>
              ))}
            </Select>
          </Field>
          <div className="md:col-span-2" role="group" aria-label="Data source">
            <span className="label mb-1.5 block">Data source</span>
            <div className="flex gap-2">
              {(['SIMULATED', 'EXTERNAL'] as const).map((s) => (
                <button key={s} type="button" onClick={() => setSource(s)} className={clsx('flex-1 rounded-md border p-2 text-left text-xs', source === s ? 'border-signal/60 bg-signal/8 text-fog-100' : 'border-ink-600 text-fog-400')}>
                  <div className="font-medium">{s === 'SIMULATED' ? 'Simulated (synthetic)' : 'External device'}</div>
                  <div className="mt-0.5 text-[11px] text-fog-500">{s === 'SIMULATED' ? 'Server generates realistic-looking readings for testing.' : 'Your device pushes readings with an API key.'}</div>
                </button>
              ))}
            </div>
          </div>
          <Field label="Attach to building (optional)">
            <Select value={objectId} onChange={(e) => setObjectId(e.target.value)}>
              <option value="">— free position —</option>
              {objects.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </Select>
          </Field>
          {!objectId && (
            <Field label="Position x / y / z (m from origin)">
              <div className="grid grid-cols-3 gap-1">
                {[0, 1, 2].map((i) => (
                  <NumberInput key={i} value={pos[i]!} onCommit={(v) => setPos((p) => p.map((x, j) => (j === i ? v : x)) as [number, number, number])} />
                ))}
              </div>
            </Field>
          )}
          <Field label={`Alert below (${SENSOR_UNITS[type]})`}>
            <NumberInput value={low} onCommit={setLow} />
          </Field>
          <Field label={`Alert above (${SENSOR_UNITS[type]})`}>
            <NumberInput value={high} onCommit={setHigh} />
          </Field>
          <Field label="Reporting interval (s)">
            <NumberInput value={interval} min={1} max={3600} onCommit={(v) => setInterval_(Math.round(v))} />
          </Field>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={submit} loading={busy} data-testid="sensor-create">
            Register
          </Button>
        </div>
      </Modal>
      <KeyModal
        apiKey={key}
        onClose={() => {
          setKey(null);
          onClose();
        }}
      />
    </>
  );
}
