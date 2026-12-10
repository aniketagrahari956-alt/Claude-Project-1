'use client';
import { ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { errorMessage, patch } from '@/lib/api';
import { useApi } from '@/lib/useApi';
import { PageHeader } from '@/components/AppShell';
import { Badge, Button, EmptyState, Input, Select, Spinner, Stat, Tabs, formatBytes, timeAgo, toast } from '@/components/ui';
import { useAuth } from '@/stores/auth';

interface AdminUser {
  id: string;
  email: string;
  name: string;
  role: 'USER' | 'ADMIN';
  disabled: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  _count: { projectMembers: number; orgMemberships: number };
}

interface AuditEntry {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  createdAt: string;
  ip: string | null;
  metadata: unknown;
  user: { name: string; email: string } | null;
}

export default function AdminPage() {
  const user = useAuth((s) => s.user);
  const [tab, setTab] = useState<'overview' | 'users' | 'audit'>('overview');
  if (user?.role !== 'ADMIN')
    return (
      <div className="p-8">
        <EmptyState icon={<ShieldAlert className="h-5 w-5" />} title="Administrators only">
          This area is restricted to platform administrators.
        </EmptyState>
      </div>
    );
  return (
    <div className="min-h-screen">
      <PageHeader title="Administration" subtitle="Platform-wide statistics, user management and the audit trail." />
      <div className="p-6">
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { id: 'overview', label: 'Overview' },
            { id: 'users', label: 'Users' },
            { id: 'audit', label: 'Audit log' },
          ]}
        />
        <div className="mt-6">
          {tab === 'overview' && <Overview />}
          {tab === 'users' && <Users />}
          {tab === 'audit' && <Audit />}
        </div>
      </div>
    </div>
  );
}

function Overview() {
  const s = useApi<Record<string, number>>('/admin/stats', { refreshMs: 30_000 });
  if (!s.data) return <Spinner />;
  const d = s.data;
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      <Stat label="Users" value={d.users} />
      <Stat label="Organizations" value={d.organizations} />
      <Stat label="Projects" value={d.projects} />
      <Stat label="Environments" value={d.environments} />
      <Stat label="Scene objects" value={d.objects?.toLocaleString()} />
      <Stat label="Sensors" value={d.sensors} />
      <Stat label="Sensor readings" value={d.readings?.toLocaleString()} />
      <Stat label="Simulation runs" value={d.simulationRuns} sub={`${d.activeSimulations} active on this server`} tone={d.activeSimulations ? 'signal' : undefined} />
      <Stat label="Assets" value={d.assets} sub={formatBytes(d.assetBytes ?? 0)} />
      <Stat label="Database size" value={formatBytes(d.databaseBytes ?? 0)} />
    </div>
  );
}

function Users() {
  const me = useAuth((s) => s.user)!;
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const users = useApi<{ users: AdminUser[]; total: number }>(`/admin/users?limit=100${query ? `&q=${encodeURIComponent(query)}` : ''}`);
  const update = async (u: AdminUser, body: Partial<Pick<AdminUser, 'role' | 'disabled'>>) => {
    try {
      await patch(`/admin/users/${u.id}`, body);
      toast.success('User updated');
      void users.reload(true);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <div className="space-y-3">
      <form
        className="flex max-w-md gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(q.trim());
        }}
      >
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or email" />
        <Button type="submit">Search</Button>
      </form>
      <div className="panel overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-[11px] uppercase tracking-wider text-fog-500">
            <tr>
              <th className="px-3 py-2">User</th>
              <th className="px-3 py-2">Role</th>
              <th className="px-3 py-2">Status</th>
              <th className="px-3 py-2">Projects / orgs</th>
              <th className="px-3 py-2">Joined</th>
              <th className="px-3 py-2">Last login</th>
            </tr>
          </thead>
          <tbody>
            {users.data?.users.map((u) => (
              <tr key={u.id} className="border-t border-ink-700">
                <td className="px-3 py-2">
                  <div>{u.name}</div>
                  <div className="text-[11px] text-fog-500">{u.email}</div>
                </td>
                <td className="px-3 py-2">
                  <Select value={u.role} onChange={(e) => update(u, { role: e.target.value as AdminUser['role'] })} disabled={u.id === me.id} className="h-7 w-24 text-xs">
                    <option value="USER">user</option>
                    <option value="ADMIN">admin</option>
                  </Select>
                </td>
                <td className="px-3 py-2">
                  {u.disabled ? <Badge tone="rose">disabled</Badge> : <Badge tone="signal">active</Badge>}
                  {u.id !== me.id && (
                    <button type="button" className="ml-2 text-[11px] text-fog-400 hover:text-fog-100" onClick={() => update(u, { disabled: !u.disabled })}>
                      {u.disabled ? 'enable' : 'disable'}
                    </button>
                  )}
                </td>
                <td className="readout px-3 py-2">
                  {u._count.projectMembers} / {u._count.orgMemberships}
                </td>
                <td className="px-3 py-2 text-fog-400">{new Date(u.createdAt).toLocaleDateString()}</td>
                <td className="px-3 py-2 text-fog-400">{u.lastLoginAt ? timeAgo(u.lastLoginAt) : 'never'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {users.data && <p className="text-xs text-fog-500">{users.data.total} users. Disabling a user revokes all of their sessions immediately; the last active admin cannot be demoted or disabled.</p>}
    </div>
  );
}

function Audit() {
  const [action, setAction] = useState('');
  const [page, setPage] = useState(0);
  const logs = useApi<{ logs: AuditEntry[] }>(`/admin/audit?limit=50&offset=${page * 50}${action ? `&action=${encodeURIComponent(action)}` : ''}`);
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <Select value={action} onChange={(e) => { setAction(e.target.value); setPage(0); }} className="h-8 w-56 text-xs">
          <option value="">All actions</option>
          {['user.', 'project.', 'org.', 'scene.', 'object.', 'gis.', 'sensor.', 'simulation.', 'asset.', 'admin.', 'environment.'].map((a) => (
            <option key={a} value={a}>
              {a}*
            </option>
          ))}
        </Select>
      </div>
      <div className="panel overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="text-left text-[11px] uppercase tracking-wider text-fog-500">
            <tr>
              <th className="px-3 py-2">When</th>
              <th className="px-3 py-2">Who</th>
              <th className="px-3 py-2">Action</th>
              <th className="px-3 py-2">Entity</th>
              <th className="px-3 py-2">Details</th>
              <th className="px-3 py-2">IP</th>
            </tr>
          </thead>
          <tbody>
            {logs.data?.logs.map((l) => (
              <tr key={l.id} className="border-t border-ink-700 align-top">
                <td className="whitespace-nowrap px-3 py-1.5 text-fog-400" title={l.createdAt}>
                  {timeAgo(l.createdAt)}
                </td>
                <td className="px-3 py-1.5">{l.user?.email ?? 'system'}</td>
                <td className="readout px-3 py-1.5 text-signal">{l.action}</td>
                <td className="px-3 py-1.5 text-fog-300">
                  {l.entityType} <span className="readout text-fog-500">{l.entityId?.slice(-8)}</span>
                </td>
                <td className="readout max-w-xs truncate px-3 py-1.5 text-fog-500" title={JSON.stringify(l.metadata)}>
                  {l.metadata ? JSON.stringify(l.metadata) : ''}
                </td>
                <td className="px-3 py-1.5 text-fog-500">{l.ip ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex gap-2">
        <Button size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>
          Newer
        </Button>
        <Button size="sm" disabled={(logs.data?.logs.length ?? 0) < 50} onClick={() => setPage(page + 1)}>
          Older
        </Button>
      </div>
      <p className="text-[11px] text-fog-500">The audit log is append-only at the database level (a trigger rejects updates and deletes).</p>
    </div>
  );
}
