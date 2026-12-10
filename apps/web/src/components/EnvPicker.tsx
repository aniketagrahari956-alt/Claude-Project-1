'use client';
/**
 * Project → environment picker shared by the map, simulation, monitoring and
 * analytics screens. The selection lives in the `?env=` query parameter so
 * links from the project page and the editor deep-link straight in.
 */
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { get } from '@/lib/api';
import type { EnvironmentSummary, Project } from '@/lib/types';
import { Select } from './ui';

export interface EnvContext {
  environment: EnvironmentSummary;
  project: { id: string; name: string; kind: string; archived: boolean };
  myRole: 'OWNER' | 'EDITOR' | 'VIEWER';
}

export function useEnvParam() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const envId = params.get('env');
  const setEnvId = (id: string | null) => {
    const sp = new URLSearchParams(params.toString());
    if (id) sp.set('env', id);
    else sp.delete('env');
    router.replace(`${pathname}?${sp.toString()}`);
  };
  return { envId, setEnvId };
}

/** Loads the environment context for `envId` (role, project); null while loading or when none is selected. */
export function useEnvContext(envId: string | null) {
  const [ctx, setCtx] = useState<EnvContext | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    setError(null);
    if (!envId) {
      setCtx(null);
      return;
    }
    let alive = true;
    get<EnvContext>(`/environments/${envId}`)
      .then((r) => alive && setCtx(r))
      .catch(() => alive && setError('Environment not found or not accessible'));
    return () => {
      alive = false;
    };
  }, [envId, version]);
  // drop context belonging to a previously selected environment
  const current = ctx && ctx.environment.id === envId ? ctx : null;
  return { ctx: current, error, reload: () => setVersion((v) => v + 1) };
}

export function EnvPicker({ envId, onChange, projectId }: { envId: string | null; onChange: (id: string | null) => void; projectId?: string }) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [pid, setPid] = useState<string>(projectId ?? '');
  const [envs, setEnvs] = useState<EnvironmentSummary[]>([]);

  useEffect(() => {
    get<{ projects: Project[] }>('/projects?limit=100')
      .then((r) => setProjects(r.projects))
      .catch(() => setProjects([]));
  }, []);

  useEffect(() => {
    if (projectId) setPid(projectId);
  }, [projectId]);

  // pick the first project automatically when nothing is selected yet
  useEffect(() => {
    if (!pid && !envId && projects[0]) setPid(projects[0].id);
  }, [pid, envId, projects]);

  useEffect(() => {
    if (!pid) return;
    let alive = true;
    get<{ environments: EnvironmentSummary[] }>(`/projects/${pid}/environments`)
      .then((r) => {
        if (!alive) return;
        setEnvs(r.environments);
        if ((!envId || !r.environments.some((e) => e.id === envId)) && r.environments[0]) onChange(r.environments[0].id);
      })
      .catch(() => alive && setEnvs([]));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pid]);

  return (
    <div className="flex items-center gap-2">
      <Select value={pid} onChange={(e) => setPid(e.target.value)} className="h-8 w-48 text-xs" aria-label="Project">
        {!pid && <option value="">Select project…</option>}
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </Select>
      <Select value={envId ?? ''} onChange={(e) => onChange(e.target.value || null)} className="h-8 w-48 text-xs" aria-label="Environment" disabled={!envs.length}>
        {!envs.length && <option value="">No environments</option>}
        {envs.map((e) => (
          <option key={e.id} value={e.id}>
            {e.name}
          </option>
        ))}
      </Select>
    </div>
  );
}
