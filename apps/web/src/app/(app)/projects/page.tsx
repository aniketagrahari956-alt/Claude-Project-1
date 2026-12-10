'use client';
import { PROJECT_KINDS } from '@dt/shared';
import { Archive, Boxes, MapPin, Plus, Search, Users } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { PageHeader } from '@/components/AppShell';
import { Badge, Button, EmptyState, Field, Input, Modal, Select, Spinner, Textarea, timeAgo, toast } from '@/components/ui';
import { errorMessage, post } from '@/lib/api';
import type { Project } from '@/lib/types';
import { useApi } from '@/lib/useApi';
import { useAuth } from '@/stores/auth';

function ProjectsInner() {
  const params = useSearchParams();
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('');
  const [archived, setArchived] = useState(false);
  const [creating, setCreating] = useState(params.get('new') === '1');
  const query = new URLSearchParams({ limit: '100', archived: String(archived), ...(q ? { q } : {}), ...(kind ? { kind } : {}) });
  const { data, loading, reload } = useApi<{ projects: Project[]; total: number }>(`/projects?${query}`);

  return (
    <div>
      <PageHeader
        title="Project explorer"
        subtitle={data ? `${data.total} project${data.total === 1 ? '' : 's'}` : ' '}
        actions={
          <Button variant="primary" onClick={() => setCreating(true)}>
            <Plus className="h-4 w-4" /> New project
          </Button>
        }
      />
      <div className="flex flex-wrap items-center gap-2 px-8 pt-5">
        <div className="relative w-72">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-fog-500" />
          <Input className="pl-8" placeholder="Search projects…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search projects" />
        </div>
        <Select className="w-44" value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Filter by kind">
          <option value="">All kinds</option>
          {PROJECT_KINDS.map((k) => (
            <option key={k} value={k}>
              {k.charAt(0) + k.slice(1).toLowerCase()}
            </option>
          ))}
        </Select>
        <Button variant={archived ? 'primary' : 'subtle'} size="md" onClick={() => setArchived(!archived)}>
          <Archive className="h-4 w-4" /> {archived ? 'Showing archived' : 'Archived'}
        </Button>
      </div>
      <div className="p-8 pt-5">
        {loading && !data ? (
          <Spinner />
        ) : data?.projects.length ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {data.projects.map((p) => (
              <Link key={p.id} href={`/projects/${p.id}`} className="panel group block p-5 transition hover:border-signal/40">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="truncate font-medium group-hover:text-signal">{p.name}</div>
                    <div className="mt-0.5 truncate text-xs text-fog-500">{p.org?.name}</div>
                  </div>
                  <Badge tone="signal">{p.kind.toLowerCase()}</Badge>
                </div>
                <p className="mt-3 line-clamp-2 h-10 text-sm text-fog-400">{p.description || 'No description'}</p>
                <div className="mt-4 flex items-center gap-4 text-xs text-fog-500">
                  <span className="readout flex items-center gap-1">
                    <MapPin className="h-3.5 w-3.5" /> {p.latitude.toFixed(3)}, {p.longitude.toFixed(3)}
                  </span>
                  <span className="flex items-center gap-1">
                    <Boxes className="h-3.5 w-3.5" /> {p._count?.environments ?? 0}
                  </span>
                  <span className="flex items-center gap-1">
                    <Users className="h-3.5 w-3.5" /> {p._count?.members ?? 0}
                  </span>
                  <span className="ml-auto">{p.myRole?.toLowerCase()}</span>
                </div>
                <div className="mt-2 text-[11px] text-fog-500">Updated {timeAgo(p.updatedAt)}</div>
              </Link>
            ))}
          </div>
        ) : (
          <EmptyState
            icon={<Boxes className="h-7 w-7" />}
            title={archived ? 'No archived projects' : 'No projects match'}
            action={!archived && <Button variant="primary" onClick={() => setCreating(true)}>Create a project</Button>}
          >
            A project groups environments, sensors, simulations and assets for one real-world site.
          </EmptyState>
        )}
      </div>
      <CreateProjectModal open={creating} onClose={() => setCreating(false)} onCreated={() => void reload()} />
    </div>
  );
}

function CreateProjectModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: () => void }) {
  const router = useRouter();
  const orgs = useAuth((s) => s.organizations);
  const [form, setForm] = useState({ organizationId: '', name: '', description: '', kind: 'CITY', latitude: '', longitude: '' });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!form.organizationId && orgs[0]) setForm((f) => ({ ...f, organizationId: orgs[0]!.id }));
  }, [orgs, form.organizationId]);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm({ ...form, [k]: e.target.value });
  const lat = Number(form.latitude);
  const lon = Number(form.longitude);
  const coordsOk = form.latitude !== '' && form.longitude !== '' && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;

  return (
    <Modal open={open} onClose={onClose} title="New digital twin project">
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            const r = await post<{ project: Project }>('/projects', { ...form, latitude: lat, longitude: lon });
            toast.success('Project created');
            onCreated();
            router.push(`/projects/${r.project.id}`);
          } catch (err) {
            toast.error(errorMessage(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        <Field label="Organization">
          <Select value={form.organizationId} onChange={set('organizationId')} required>
            {orgs.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Name">
          <Input required maxLength={120} value={form.name} onChange={set('name')} placeholder="e.g. North Campus" />
        </Field>
        <Field label="Type">
          <Select value={form.kind} onChange={set('kind')}>
            {PROJECT_KINDS.map((k) => (
              <option key={k} value={k}>
                {k.charAt(0) + k.slice(1).toLowerCase()}
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Latitude (WGS84)">
            <Input required inputMode="decimal" value={form.latitude} onChange={set('latitude')} placeholder="52.5163" />
          </Field>
          <Field label="Longitude (WGS84)">
            <Input required inputMode="decimal" value={form.longitude} onChange={set('longitude')} placeholder="13.3777" />
          </Field>
        </div>
        <button
          type="button"
          className="text-xs text-signal hover:underline"
          onClick={() =>
            navigator.geolocation?.getCurrentPosition(
              (p) => setForm((f) => ({ ...f, latitude: p.coords.latitude.toFixed(6), longitude: p.coords.longitude.toFixed(6) })),
              () => toast.warning('Location unavailable'),
            )
          }
        >
          Use my current location
        </button>
        <Field label="Description">
          <Textarea maxLength={2000} value={form.description} onChange={set('description')} />
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={busy} disabled={!coordsOk || !form.name}>
            Create project
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export default function ProjectsPage() {
  return (
    <Suspense>
      <ProjectsInner />
    </Suspense>
  );
}
