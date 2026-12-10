'use client';
import { PROJECT_KINDS, PROJECT_ROLES, projectRoleAllows } from '@dt/shared';
import { Activity, Box, FileUp, Globe2, Layers, Plus, Trash2, Workflow } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { PageHeader } from '@/components/AppShell';
import { Badge, Button, EmptyState, Field, Input, Modal, Select, Spinner, Tabs, Textarea, formatBytes, timeAgo, toast } from '@/components/ui';
import { api, del, errorMessage, patch, post } from '@/lib/api';
import type { Asset, EnvironmentSummary, Project } from '@/lib/types';
import { useApi } from '@/lib/useApi';

type Tab = 'environments' | 'members' | 'assets' | 'settings' | 'audit';

export default function ProjectPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const { data, loading, reload, error } = useApi<{ project: Project }>(`/projects/${projectId}`);
  const [tab, setTab] = useState<Tab>('environments');
  const p = data?.project;
  if (loading && !p) return <div className="p-10"><Spinner /></div>;
  if (error || !p) return <div className="p-10 text-rose">{error ?? 'Not found'}</div>;
  const can = (a: Parameters<typeof projectRoleAllows>[1]) => projectRoleAllows(p.myRole, a);

  return (
    <div>
      <PageHeader
        crumbs={[{ href: '/projects', label: 'Projects' }]}
        title={
          <span className="flex items-center gap-3">
            {p.name}
            <Badge tone="signal">{p.kind.toLowerCase()}</Badge>
            {p.archived && <Badge tone="amber">archived</Badge>}
          </span>
        }
        subtitle={
          <span className="readout">
            {p.org?.name} · {p.latitude.toFixed(5)}, {p.longitude.toFixed(5)} · your role: {p.myRole?.toLowerCase()}
          </span>
        }
        actions={
          <Link href={`/analytics?project=${p.id}`} className="text-sm text-signal hover:underline">
            Analytics →
          </Link>
        }
      />
      <div className="px-8 pt-3">
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { id: 'environments', label: 'Environments' },
            { id: 'members', label: 'Members' },
            { id: 'assets', label: 'Assets' },
            ...(can('project:update') ? [{ id: 'settings' as Tab, label: 'Settings' }] : []),
            ...(can('audit:read') ? [{ id: 'audit' as Tab, label: 'Audit log' }] : []),
          ]}
        />
      </div>
      <div className="p-8">
        {tab === 'environments' && <EnvironmentsTab project={p} canWrite={can('environment:write')} onChange={() => void reload()} />}
        {tab === 'members' && <MembersTab project={p} canManage={can('project:manage_members')} />}
        {tab === 'assets' && <AssetsTab project={p} canUpload={can('asset:upload')} />}
        {tab === 'settings' && <SettingsTab project={p} onChange={() => void reload()} canDelete={can('project:delete')} />}
        {tab === 'audit' && <AuditTab projectId={p.id} />}
      </div>
    </div>
  );
}

function EnvironmentsTab({ project, canWrite, onChange }: { project: Project; canWrite: boolean; onChange: () => void }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: '', description: '', originLat: String(project.latitude), originLon: String(project.longitude) });
  const envs = project.environments ?? [];
  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <div className="text-sm text-fog-400">Each environment is a 3D scene anchored at a geographic origin.</div>
        {canWrite && (
          <Button onClick={() => setOpen(true)}>
            <Plus className="h-4 w-4" /> New environment
          </Button>
        )}
      </div>
      {envs.length ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {envs.map((e: EnvironmentSummary) => (
            <div key={e.id} className="panel corner-ticks p-5">
              <div className="flex items-start justify-between">
                <div>
                  <div className="font-medium">{e.name}</div>
                  <div className="readout mt-0.5 text-xs text-fog-500">
                    origin {e.originLat.toFixed(5)}, {e.originLon.toFixed(5)} · terrain {e.terrain.mode}
                  </div>
                </div>
                <span className="text-xs text-fog-500">updated {timeAgo(e.updatedAt)}</span>
              </div>
              <div className="readout mt-4 grid grid-cols-4 gap-2 text-center">
                {[
                  ['objects', e._count?.objects],
                  ['sensors', e._count?.sensors],
                  ['GIS layers', e._count?.layers],
                  ['sim configs', e._count?.simConfigs],
                ].map(([l, v]) => (
                  <div key={l as string} className="rounded bg-ink-850 py-2">
                    <div className="text-lg">{v ?? 0}</div>
                    <div className="label !text-[9px]">{l}</div>
                  </div>
                ))}
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <Link href={`/workspace/${e.id}`} className="flex h-8 items-center gap-1.5 rounded-md bg-signal px-3 text-xs font-medium text-ink-950">
                  <Box className="h-3.5 w-3.5" /> Open 3D editor
                </Link>
                <Link href={`/map?env=${e.id}`} className="flex h-8 items-center gap-1.5 rounded-md border border-ink-600 bg-ink-750 px-3 text-xs">
                  <Globe2 className="h-3.5 w-3.5" /> GIS map
                </Link>
                <Link href={`/simulations?env=${e.id}`} className="flex h-8 items-center gap-1.5 rounded-md border border-ink-600 bg-ink-750 px-3 text-xs">
                  <Workflow className="h-3.5 w-3.5" /> Simulations
                </Link>
                <Link href={`/monitoring?env=${e.id}`} className="flex h-8 items-center gap-1.5 rounded-md border border-ink-600 bg-ink-750 px-3 text-xs">
                  <Activity className="h-3.5 w-3.5" /> Monitoring
                </Link>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <EmptyState icon={<Layers className="h-6 w-6" />} title="No environments" />
      )}
      <Modal open={open} onClose={() => setOpen(false)} title="New environment">
        <form
          className="space-y-3"
          onSubmit={async (ev) => {
            ev.preventDefault();
            try {
              await post(`/projects/${project.id}/environments`, { ...form, originLat: Number(form.originLat), originLon: Number(form.originLon) });
              toast.success('Environment created');
              setOpen(false);
              onChange();
            } catch (err) {
              toast.error(errorMessage(err));
            }
          }}
        >
          <Field label="Name">
            <Input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Origin latitude">
              <Input required value={form.originLat} onChange={(e) => setForm({ ...form, originLat: e.target.value })} />
            </Field>
            <Field label="Origin longitude">
              <Input required value={form.originLon} onChange={(e) => setForm({ ...form, originLon: e.target.value })} />
            </Field>
          </div>
          <Field label="Description">
            <Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </Field>
          <div className="flex justify-end">
            <Button variant="primary" type="submit">Create</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

interface Member {
  id: string;
  email: string;
  name: string;
  role: 'OWNER' | 'EDITOR' | 'VIEWER';
}

function MembersTab({ project, canManage }: { project: Project; canManage: boolean }) {
  const { data, reload } = useApi<{ members: Member[] }>(`/projects/${project.id}/members`);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('VIEWER');
  return (
    <div className="max-w-3xl">
      {canManage && (
        <form
          className="panel mb-5 flex flex-wrap items-end gap-3 p-4"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await post(`/projects/${project.id}/members`, { email, role });
              setEmail('');
              toast.success('Member added');
              void reload();
            } catch (err) {
              toast.error(errorMessage(err));
            }
          }}
        >
          <Field label="Invite registered user by email" className="flex-1">
            <Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Field label="Role">
            <Select value={role} onChange={(e) => setRole(e.target.value)}>
              {PROJECT_ROLES.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </Select>
          </Field>
          <Button type="submit" variant="primary">Add</Button>
        </form>
      )}
      <div className="panel divide-y divide-ink-700/60">
        {data?.members.map((m) => (
          <div key={m.id} className="flex items-center gap-3 px-4 py-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-ink-700 text-xs">{m.name.slice(0, 2).toUpperCase()}</div>
            <div className="min-w-0 flex-1">
              <div className="text-sm">
                {m.name} {m.id === project.ownerId && <Badge tone="signal">owner</Badge>}
              </div>
              <div className="text-xs text-fog-500">{m.email}</div>
            </div>
            {canManage && m.id !== project.ownerId ? (
              <>
                <Select
                  className="w-28"
                  value={m.role}
                  aria-label={`Role for ${m.name}`}
                  onChange={async (e) => {
                    try {
                      await patch(`/projects/${project.id}/members/${m.id}`, { role: e.target.value });
                      void reload();
                    } catch (err) {
                      toast.error(errorMessage(err));
                    }
                  }}
                >
                  {PROJECT_ROLES.map((r) => (
                    <option key={r}>{r}</option>
                  ))}
                </Select>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove ${m.name}`}
                  onClick={async () => {
                    if (!confirm(`Remove ${m.name} from the project?`)) return;
                    await del(`/projects/${project.id}/members/${m.id}`).catch((err) => toast.error(errorMessage(err)));
                    void reload();
                  }}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </>
            ) : (
              <Badge>{m.role}</Badge>
            )}
          </div>
        ))}
      </div>
      <p className="mt-3 text-xs text-fog-500">Organization members automatically get viewer access; organization admins get owner access.</p>
    </div>
  );
}

function AssetsTab({ project, canUpload }: { project: Project; canUpload: boolean }) {
  const { data, reload } = useApi<{ assets: Asset[] }>(`/projects/${project.id}/assets`);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div>
      {canUpload && (
        <div className="mb-4 flex items-center gap-3">
          <input
            ref={input}
            type="file"
            hidden
            accept=".glb,.gltf,.png,.jpg,.jpeg,.webp"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              const fd = new FormData();
              fd.append('file', f);
              setBusy(true);
              try {
                const r = await api<{ deduplicated?: boolean }>(`/projects/${project.id}/assets`, { method: 'POST', body: fd });
                toast.success(r.deduplicated ? 'Identical file already uploaded' : 'Asset uploaded');
                void reload();
              } catch (err) {
                toast.error(errorMessage(err));
              } finally {
                setBusy(false);
                e.target.value = '';
              }
            }}
          />
          <Button loading={busy} onClick={() => input.current?.click()}>
            <FileUp className="h-4 w-4" /> Upload model / texture
          </Button>
          <span className="text-xs text-fog-500">.glb, .gltf, .png, .jpg, .webp — content is verified server-side</span>
        </div>
      )}
      <div className="panel overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-ink-850 text-left">
            <tr className="label">
              <th className="px-4 py-2 font-normal">File</th>
              <th className="px-4 py-2 font-normal">Kind</th>
              <th className="px-4 py-2 font-normal">Size</th>
              <th className="px-4 py-2 font-normal">Used by</th>
              <th className="px-4 py-2 font-normal">Uploaded</th>
              <th />
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-700/60">
            {data?.assets.map((a) => (
              <tr key={a.id}>
                <td className="px-4 py-2">
                  <a className="hover:text-signal" href={`/api/assets/${a.id}/file`}>{a.filename}</a>
                </td>
                <td className="px-4 py-2"><Badge>{a.kind}</Badge></td>
                <td className="readout px-4 py-2 text-fog-400">{formatBytes(a.sizeBytes)}</td>
                <td className="px-4 py-2 text-fog-400">{(a._count?.objects ?? 0) + (a._count?.layers ?? 0)}</td>
                <td className="px-4 py-2 text-fog-400">{timeAgo(a.createdAt)} · {a.uploadedBy?.name}</td>
                <td className="px-4 py-2 text-right">
                  {canUpload && (
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Delete ${a.filename}`}
                      onClick={async () => {
                        const used = a._count?.objects ?? 0;
                        if (!confirm(used ? `This asset is used by ${used} object(s); delete them too?` : `Delete ${a.filename}?`)) return;
                        await del(`/assets/${a.id}${used ? '?force=true' : ''}`).catch((err) => toast.error(errorMessage(err)));
                        void reload();
                      }}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!data?.assets.length && <div className="p-6 text-center text-sm text-fog-500">No assets uploaded yet.</div>}
      </div>
    </div>
  );
}

function SettingsTab({ project, onChange, canDelete }: { project: Project; onChange: () => void; canDelete: boolean }) {
  const router = useRouter();
  const [form, setForm] = useState({ name: project.name, description: project.description, kind: project.kind, latitude: String(project.latitude), longitude: String(project.longitude) });
  return (
    <div className="max-w-xl space-y-8">
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await patch(`/projects/${project.id}`, { ...form, latitude: Number(form.latitude), longitude: Number(form.longitude) });
            toast.success('Saved');
            onChange();
          } catch (err) {
            toast.error(errorMessage(err));
          }
        }}
      >
        <Field label="Name"><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
        <Field label="Type">
          <Select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as Project['kind'] })}>
            {PROJECT_KINDS.map((k) => <option key={k}>{k}</option>)}
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Latitude"><Input value={form.latitude} onChange={(e) => setForm({ ...form, latitude: e.target.value })} /></Field>
          <Field label="Longitude"><Input value={form.longitude} onChange={(e) => setForm({ ...form, longitude: e.target.value })} /></Field>
        </div>
        <Field label="Description"><Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
        <Button type="submit" variant="primary">Save changes</Button>
      </form>
      {canDelete && (
        <div className="panel space-y-3 border-rose/30 p-4">
          <div className="label text-rose">Danger zone</div>
          <div className="flex items-center justify-between text-sm">
            <span>{project.archived ? 'Restore this project to editable state' : 'Archive project (read-only)'}</span>
            <Button
              onClick={async () => {
                await patch(`/projects/${project.id}`, { archived: !project.archived }).catch((err) => toast.error(errorMessage(err)));
                onChange();
              }}
            >
              {project.archived ? 'Unarchive' : 'Archive'}
            </Button>
          </div>
          <div className="flex items-center justify-between text-sm">
            <span>Permanently delete project and all its data</span>
            <Button
              variant="danger"
              onClick={async () => {
                if (prompt(`Type the project name "${project.name}" to confirm deletion`) !== project.name) return;
                try {
                  await del(`/projects/${project.id}`);
                  toast.success('Project deleted');
                  router.replace('/projects');
                } catch (err) {
                  toast.error(errorMessage(err));
                }
              }}
            >
              Delete
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function AuditTab({ projectId }: { projectId: string }) {
  const { data } = useApi<{ logs: { id: string; action: string; entityType: string; createdAt: string; ip: string | null; user: { name: string } | null; metadata: unknown }[] }>(`/projects/${projectId}/audit?limit=200`);
  return (
    <div className="panel overflow-hidden">
      <table className="w-full text-sm">
        <thead className="bg-ink-850 text-left">
          <tr className="label">
            <th className="px-4 py-2 font-normal">When</th>
            <th className="px-4 py-2 font-normal">Who</th>
            <th className="px-4 py-2 font-normal">Action</th>
            <th className="px-4 py-2 font-normal">Details</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-ink-700/60">
          {data?.logs.map((l) => (
            <tr key={l.id}>
              <td className="readout whitespace-nowrap px-4 py-2 text-xs text-fog-400">{new Date(l.createdAt).toLocaleString()}</td>
              <td className="px-4 py-2">{l.user?.name ?? 'system'}</td>
              <td className="px-4 py-2"><Badge tone="sky">{l.action}</Badge></td>
              <td className="readout max-w-md truncate px-4 py-2 text-xs text-fog-500">{JSON.stringify(l.metadata)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
