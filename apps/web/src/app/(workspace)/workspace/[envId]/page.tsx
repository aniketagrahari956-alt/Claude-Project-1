'use client';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { use, useCallback, useEffect, useState } from 'react';
import { ApiError, errorMessage, get, post } from '@/lib/api';
import type { EnvironmentSummary, SceneObject } from '@/lib/types';
import { focusOn } from '@/components/editor/focus';
import { Inspector } from '@/components/editor/Inspector';
import { LeftPanel } from '@/components/editor/LeftPanel';
import { SimDock } from '@/components/editor/SimDock';
import { Toolbar } from '@/components/editor/Toolbar';
import { EmptyState, Spinner, toast } from '@/components/ui';
import { useEditor, type SaveTransport } from '@/stores/editor';
import { useSimView } from '@/stores/simView';

const Viewport = dynamic(() => import('@/components/editor/Viewport'), {
  ssr: false,
  loading: () => (
    <div className="flex h-full items-center justify-center">
      <Spinner className="h-6 w-6" />
    </div>
  ),
});

/** Above this many objects the editor streams 400 m chunks around the camera instead of loading everything. */
const FULL_LOAD_LIMIT = 3000;

interface EnvResponse {
  environment: EnvironmentSummary;
  project: { id: string; name: string; kind: string; archived: boolean };
  myRole: 'OWNER' | 'EDITOR' | 'VIEWER';
}

const transport: SaveTransport = {
  batch: (envId, body) => post(`/environments/${envId}/objects/batch`, body as Record<string, unknown>),
};

export default function WorkspacePage({ params }: { params: Promise<{ envId: string }> }) {
  const { envId } = use(params);
  const [info, setInfo] = useState<EnvResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const init = useEditor((s) => s.init);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const r = await get<EnvResponse>(`/environments/${envId}`);
        if (!alive) return;
        const canEdit = (r.myRole === 'OWNER' || r.myRole === 'EDITOR') && !r.project.archived;
        init(envId, r.environment, canEdit);
        useSimView.getState().setRun(null);
        setInfo(r);
        const ext = await get<{ count: number }>(`/environments/${envId}/objects/extent`);
        if (ext.count > FULL_LOAD_LIMIT) {
          useEditor.getState().setChunkMode(true);
        } else {
          const objs: SceneObject[] = [];
          let cursor: string | null = null;
          do {
            const page: { objects: SceneObject[]; nextCursor: string | null } = await get(`/environments/${envId}/objects?limit=2000${cursor ? `&cursor=${cursor}` : ''}`);
            objs.push(...page.objects);
            cursor = page.nextCursor;
          } while (cursor && alive);
          if (alive) useEditor.getState().ingest(objs);
        }
      } catch (e) {
        if (alive) setError(e instanceof ApiError && e.status === 404 ? 'Environment not found, or you do not have access to it.' : errorMessage(e));
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [envId, init]);

  const save = useCallback(async () => {
    const s = useEditor.getState();
    if (!s.canEdit || s.saving || s.dirtyCount() === 0) return;
    try {
      const r = await s.save(transport);
      toast.success(`Saved · ${r.created} created, ${r.updated} updated, ${r.deleted} deleted`);
    } catch (e) {
      toast.error(`Save failed: ${errorMessage(e)}`);
    }
  }, []);

  useKeyboard(save);

  // warn before losing unsaved work
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => {
      if (useEditor.getState().dirtyCount() > 0) e.preventDefault();
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, []);

  if (error)
    return (
      <div className="flex h-screen items-center justify-center bg-blueprint">
        <EmptyState title="Can't open workspace" action={<Link href="/projects" className="text-signal">Back to projects</Link>}>
          {error}
        </EmptyState>
      </div>
    );
  if (!info)
    return (
      <div className="flex h-screen items-center justify-center bg-blueprint">
        <Spinner className="h-6 w-6" />
      </div>
    );

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-ink-950 text-fog-100">
      <Toolbar
        projectId={info.project.id}
        projectName={info.project.name}
        envName={info.environment.name}
        onSave={save}
        onEnvSettings={() => useEditor.getState().select(null)}
      />
      <div className="flex min-h-0 flex-1">
        <LeftPanel projectId={info.project.id} />
        <main className="relative min-w-0 flex-1">
          <Viewport envId={envId} lat={info.environment.originLat} />
          {loading && (
            <div className="absolute left-3 top-3 flex items-center gap-2 rounded bg-ink-900/90 px-2 py-1 text-xs text-fog-300">
              <Spinner className="h-3 w-3" /> Loading scene…
            </div>
          )}
          <SimDock envId={envId} />
        </main>
        <Inspector lat={info.environment.originLat} lon={info.environment.originLon} />
      </div>
    </div>
  );
}

function useKeyboard(save: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      const s = useEditor.getState();
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && k === 's') {
        e.preventDefault();
        save();
      } else if (mod && k === 'z') {
        e.preventDefault();
        if (e.shiftKey) s.redo();
        else s.undo();
      } else if (mod && k === 'y') {
        e.preventDefault();
        s.redo();
      } else if (mod && k === 'd') {
        e.preventDefault();
        if (s.canEdit && s.selected.length) s.duplicate(s.selected);
      } else if (mod) return;
      else if (k === 'delete' || k === 'backspace') {
        if (s.selected.length) s.remove(s.selected);
      } else if (k === 'escape') {
        if (s.drawPoints.length || s.measure.length) s.cancelDrawing();
        else if (s.tool !== 'select') s.setTool('select');
        else s.select(null);
      } else if (k === 'enter') {
        s.finishDrawing();
      } else if (k === 'q') s.setTool('select');
      else if (k === 'w') s.setTool('translate');
      else if (k === 'e') s.setTool('rotate');
      else if (k === 'r') s.setTool('scale');
      else if (k === 'm') s.setTool('measure');
      else if (k === 'f') {
        const o = s.objects[s.selected[0] ?? ''];
        if (o) {
          focusOn(o.position[0], o.position[2], Math.max(20, (o.building?.height ?? 10) * 1.5));
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [save]);
}
