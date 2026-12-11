'use client';
import { Building, LogOut, Monitor, Plus, Trash2, UserPlus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { del, errorMessage, patch, post } from '@/lib/api';
import { useApi } from '@/lib/useApi';
import { PageHeader } from '@/components/AppShell';
import { Badge, Button, Field, Input, Select, Spinner, Tabs, timeAgo, toast } from '@/components/ui';
import { useAuth } from '@/stores/auth';

interface OrgDetail {
  id: string;
  name: string;
  slug: string;
  role: 'OWNER' | 'ADMIN' | 'MEMBER';
  projectCount: number;
  members: { id: string; email: string; name: string; role: 'OWNER' | 'ADMIN' | 'MEMBER'; joinedAt: string }[];
}

export default function SettingsPage() {
  const [tab, setTab] = useState<'profile' | 'security' | 'orgs'>('profile');
  return (
    <div className="min-h-screen">
      <PageHeader title="Settings" subtitle="Your profile, security and organizations." />
      <div className="max-w-4xl p-6">
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { id: 'profile', label: 'Profile' },
            { id: 'security', label: 'Security & sessions' },
            { id: 'orgs', label: 'Organizations' },
          ]}
        />
        <div className="mt-6">
          {tab === 'profile' && <Profile />}
          {tab === 'security' && <Security />}
          {tab === 'orgs' && <Organizations />}
        </div>
      </div>
    </div>
  );
}

function Profile() {
  const user = useAuth((s) => s.user)!;
  const load = useAuth((s) => s.load);
  const [name, setName] = useState(user.name);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await patch('/auth/me', { name });
      await load();
      toast.success('Profile updated');
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="panel max-w-lg space-y-4 p-5">
      <Field label="Name">
        <Input value={name} onChange={(e) => setName(e.target.value)} data-testid="profile-name" />
      </Field>
      <Field label="Email" hint="Email changes are not supported yet.">
        <Input value={user.email} disabled />
      </Field>
      <div className="flex items-center gap-2 text-xs text-fog-400">
        Platform role: <Badge tone={user.role === 'ADMIN' ? 'violet' : 'neutral'}>{user.role.toLowerCase()}</Badge> · member since {new Date(user.createdAt).toLocaleDateString()}
      </div>
      <Button variant="primary" onClick={save} loading={busy} disabled={!name.trim() || name === user.name} data-testid="profile-save">
        Save
      </Button>
    </div>
  );
}

function Security() {
  const router = useRouter();
  const logout = useAuth((s) => s.logout);
  const sessions = useApi<{ sessions: { id: string; createdAt: string; userAgent: string | null; ip: string | null; expiresAt: string; current: boolean }[] }>('/auth/sessions');
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const change = async () => {
    if (next !== confirm) return toast.error('New passwords do not match');
    setBusy(true);
    try {
      await patch('/auth/me', { currentPassword: cur, newPassword: next });
      toast.success('Password changed. Other sessions were signed out.');
      setCur('');
      setNext('');
      setConfirm('');
      void sessions.reload(true);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const revokeAll = async () => {
    if (!window.confirm('Sign out of all sessions, including this one?')) return;
    try {
      await post('/auth/sessions/revoke-all');
    } finally {
      await logout();
      router.replace('/login');
    }
  };
  return (
    <div className="grid gap-5 md:grid-cols-2">
      <div className="panel space-y-3 p-5">
        <div className="label">Change password</div>
        <Field label="Current password">
          <Input type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} />
        </Field>
        <Field label="New password" hint="At least 10 characters with letters and numbers.">
          <Input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
        </Field>
        <Field label="Confirm new password">
          <Input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </Field>
        <Button variant="primary" onClick={change} loading={busy} disabled={!cur || next.length < 10}>
          Change password
        </Button>
      </div>
      <div className="panel p-5">
        <div className="mb-3 flex items-center justify-between">
          <span className="label">Active sessions</span>
          <Button size="sm" variant="danger" onClick={revokeAll}>
            <LogOut className="h-3 w-3" /> Sign out everywhere
          </Button>
        </div>
        {sessions.loading && <Spinner />}
        <ul className="space-y-2">
          {sessions.data?.sessions.map((s) => (
            <li key={s.id} className="flex items-start gap-3 rounded-md bg-ink-800/60 p-2.5 text-xs">
              <Monitor className="mt-0.5 h-4 w-4 text-fog-400" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-fog-200" title={s.userAgent ?? ''}>
                  {describeUA(s.userAgent)} {s.current && <Badge tone="signal">this device</Badge>}
                </div>
                <div className="text-fog-500">
                  {s.ip ?? 'unknown IP'} · signed in {timeAgo(s.createdAt)}
                </div>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function describeUA(ua: string | null) {
  if (!ua) return 'Unknown client';
  const browser = /Firefox\//.test(ua) ? 'Firefox' : /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Linux/.test(ua) ? 'Linux' : '';
  return `${browser}${os ? ` on ${os}` : ''}`;
}

function Organizations() {
  const orgs = useApi<{ organizations: { id: string; name: string; role: string | null; memberCount: number; projectCount: number }[] }>('/orgs');
  const loadAuth = useAuth((s) => s.load);
  const mine = (orgs.data?.organizations ?? []).filter((o) => o.role);
  const [sel, setSel] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  useEffect(() => {
    if (!sel && mine[0]) setSel(mine[0].id);
  }, [mine, sel]);
  const create = async () => {
    try {
      const r = await post<{ organization: { id: string } }>('/orgs', { name: newName });
      setNewName('');
      await orgs.reload(true);
      await loadAuth();
      setSel(r.organization.id);
      toast.success('Organization created');
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <div className="grid gap-5 md:grid-cols-[240px_1fr]">
      <div className="space-y-2">
        {mine.map((o) => (
          <button key={o.id} type="button" onClick={() => setSel(o.id)} className={`flex w-full items-center gap-2 rounded-md border p-2.5 text-left text-sm ${sel === o.id ? 'border-signal/50 bg-signal/8' : 'border-ink-700 bg-ink-800/50 hover:border-ink-500'}`}>
            <Building className="h-4 w-4 text-fog-400" />
            <div className="min-w-0 flex-1">
              <div className="truncate">{o.name}</div>
              <div className="text-[11px] text-fog-500">
                {o.role?.toLowerCase()} · {o.memberCount} members · {o.projectCount} projects
              </div>
            </div>
          </button>
        ))}
        <form
          className="flex gap-1 pt-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (newName.trim()) void create();
          }}
        >
          <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="New organization" className="h-8 text-xs" />
          <Button size="sm" type="submit" disabled={!newName.trim()}>
            <Plus className="h-3 w-3" />
          </Button>
        </form>
      </div>
      {sel && <OrgPanel key={sel} orgId={sel} onChanged={() => orgs.reload(true)} />}
    </div>
  );
}

function OrgPanel({ orgId, onChanged }: { orgId: string; onChanged: () => void }) {
  const me = useAuth((s) => s.user)!;
  const org = useApi<{ organization: OrgDetail }>(`/orgs/${orgId}`);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'MEMBER' | 'ADMIN' | 'OWNER'>('MEMBER');
  const [name, setName] = useState('');
  const o = org.data?.organization;
  useEffect(() => {
    if (o) setName(o.name);
  }, [o]);
  if (org.error) return <p className="text-sm text-fog-400">You are no longer a member of this organization.</p>;
  if (!o) return <Spinner />;
  const manage = o.role === 'OWNER' || o.role === 'ADMIN';
  const act = async (fn: () => Promise<unknown>, msg: string) => {
    try {
      await fn();
      toast.success(msg);
      await org.reload(true);
      onChanged();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <div className="panel space-y-5 p-5">
      <div className="flex items-end gap-2">
        <Field label="Organization name" className="flex-1">
          <Input value={name} onChange={(e) => setName(e.target.value)} disabled={!manage} />
        </Field>
        {manage && (
          <Button onClick={() => act(() => patch(`/orgs/${orgId}`, { name }), 'Renamed')} disabled={!name.trim() || name === o.name}>
            Rename
          </Button>
        )}
      </div>
      <div>
        <div className="label mb-2">Members ({o.members.length})</div>
        <table className="w-full text-sm">
          <tbody>
            {o.members.map((m) => (
              <tr key={m.id} className="border-t border-ink-700">
                <td className="py-2">
                  <div>{m.name}</div>
                  <div className="text-[11px] text-fog-500">{m.email}</div>
                </td>
                <td className="py-2">
                  {manage && m.id !== me.id ? (
                    <Select value={m.role} onChange={(e) => act(() => patch(`/orgs/${orgId}/members/${m.id}`, { role: e.target.value }), 'Role updated')} className="h-7 w-28 text-xs">
                      {['OWNER', 'ADMIN', 'MEMBER'].map((r) => (
                        <option key={r} value={r} disabled={r === 'OWNER' && o.role !== 'OWNER'}>
                          {r.toLowerCase()}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    <Badge>{m.role.toLowerCase()}</Badge>
                  )}
                </td>
                <td className="py-2 text-right">
                  {(manage || m.id === me.id) && (
                    <Button size="sm" variant="ghost" onClick={() => window.confirm(m.id === me.id ? 'Leave this organization?' : `Remove ${m.name}?`) && act(() => del(`/orgs/${orgId}/members/${m.id}`), m.id === me.id ? 'Left organization' : 'Member removed')}>
                      <Trash2 className="h-3 w-3" /> {m.id === me.id ? 'Leave' : 'Remove'}
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {manage && (
        <div>
          <div className="label mb-2">Add member</div>
          <p className="mb-2 text-[11px] text-fog-500">The person must already have an account. Org owners/admins manage every project in the org; members can view all org projects and create their own.</p>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void act(() => post(`/orgs/${orgId}/members`, { email, role }), 'Member added').then(() => setEmail(''));
            }}
          >
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="colleague@example.com" />
            <Select value={role} onChange={(e) => setRole(e.target.value as typeof role)} className="w-32">
              <option value="MEMBER">member</option>
              <option value="ADMIN">admin</option>
              {o.role === 'OWNER' && <option value="OWNER">owner</option>}
            </Select>
            <Button type="submit" disabled={!email}>
              <UserPlus className="h-3.5 w-3.5" /> Add
            </Button>
          </form>
        </div>
      )}
    </div>
  );
}
