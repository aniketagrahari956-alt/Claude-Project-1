'use client';
import clsx from 'clsx';
import {
  ArrowLeft,
  Box,
  Copy,
  Eye,
  Grid3x3,
  Magnet,
  MousePointer2,
  Move3d,
  PenLine,
  Redo2,
  Rotate3d,
  Ruler,
  Save,
  Scaling,
  Shapes,
  Sun,
  Trash2,
  Undo2,
} from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Badge, Button } from '@/components/ui';
import { useEditor, type Tool } from '@/stores/editor';

function ToolBtn({ active, onClick, title, children, disabled, testId }: { active?: boolean; onClick: () => void; title: string; children: ReactNode; disabled?: boolean; testId?: string }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      data-testid={testId}
      className={clsx(
        'flex h-8 w-8 items-center justify-center rounded-md transition-colors disabled:opacity-35',
        active ? 'bg-signal/15 text-signal ring-1 ring-signal/50' : 'text-fog-300 hover:bg-ink-700 hover:text-fog-100',
      )}
    >
      {children}
    </button>
  );
}

const TOOLS: { id: Tool; title: string; icon: ReactNode; edit?: boolean }[] = [
  { id: 'select', title: 'Select (Q)', icon: <MousePointer2 className="h-4 w-4" /> },
  { id: 'translate', title: 'Move (W)', icon: <Move3d className="h-4 w-4" /> },
  { id: 'rotate', title: 'Rotate (E)', icon: <Rotate3d className="h-4 w-4" /> },
  { id: 'scale', title: 'Scale (R)', icon: <Scaling className="h-4 w-4" /> },
  { id: 'road', title: 'Draw road (click points, Enter / double-click to finish)', icon: <PenLine className="h-4 w-4" />, edit: true },
  { id: 'zone', title: 'Draw zone (walkable area / land use)', icon: <Shapes className="h-4 w-4" />, edit: true },
  { id: 'measure', title: 'Measure distance (M)', icon: <Ruler className="h-4 w-4" /> },
];

export function Toolbar({ projectId, projectName, envName, onSave, onEnvSettings }: { projectId: string; projectName: string; envName: string; onSave: () => void; onEnvSettings: () => void }) {
  const s = useEditor();
  const dirty = s.created.size + s.updated.size + s.deleted.size;
  return (
    <div className="flex h-12 shrink-0 items-center gap-2 border-b border-ink-700 bg-ink-900/95 px-2">
      <Link href={`/projects/${projectId}`} className="flex h-8 items-center gap-1.5 rounded-md px-2 text-xs text-fog-300 hover:bg-ink-700 hover:text-fog-100" title="Back to project">
        <ArrowLeft className="h-4 w-4" />
      </Link>
      <div className="mr-2 min-w-0">
        <div className="truncate text-[11px] text-fog-400">{projectName}</div>
        <div className="truncate text-sm font-medium leading-tight text-fog-100">{envName}</div>
      </div>
      <div className="hairline mx-1 h-6 w-px bg-ink-700" />
      <div className="flex items-center gap-0.5" role="toolbar" aria-label="Editor tools">
        {TOOLS.map((t) => (
          <ToolBtn key={t.id} title={t.title} active={s.tool === t.id} disabled={t.edit && !s.canEdit} onClick={() => s.setTool(t.id)} testId={`tool-${t.id}`}>
            {t.icon}
          </ToolBtn>
        ))}
      </div>
      <div className="mx-1 h-6 w-px bg-ink-700" />
      <ToolBtn title="Undo (Ctrl+Z)" disabled={!s.past.length} onClick={s.undo} testId="undo">
        <Undo2 className="h-4 w-4" />
      </ToolBtn>
      <ToolBtn title="Redo (Ctrl+Shift+Z)" disabled={!s.future.length} onClick={s.redo} testId="redo">
        <Redo2 className="h-4 w-4" />
      </ToolBtn>
      <ToolBtn title="Duplicate (Ctrl+D)" disabled={!s.selected.length || !s.canEdit} onClick={() => s.duplicate(s.selected)}>
        <Copy className="h-4 w-4" />
      </ToolBtn>
      <ToolBtn title="Delete (Del)" disabled={!s.selected.length || !s.canEdit} onClick={() => s.remove(s.selected)} testId="delete">
        <Trash2 className="h-4 w-4" />
      </ToolBtn>
      <div className="mx-1 h-6 w-px bg-ink-700" />
      <ToolBtn title={s.snap ? `Snap: ${s.snap} m (click to cycle)` : 'Snap off (click to cycle)'} active={!!s.snap} onClick={() => s.setSnap(s.snap === 0 ? 1 : s.snap === 1 ? 5 : s.snap === 5 ? 10 : 0)}>
        <Magnet className="h-4 w-4" />
      </ToolBtn>
      {s.snap > 0 && <span className="readout text-[10px] text-signal">{s.snap}m</span>}
      <ToolBtn title="Grid" active={s.view.grid} onClick={() => s.setView({ grid: !s.view.grid })}>
        <Grid3x3 className="h-4 w-4" />
      </ToolBtn>
      <ToolBtn title="Shadows" active={s.view.shadows} onClick={() => s.setView({ shadows: !s.view.shadows })}>
        <Box className="h-4 w-4" />
      </ToolBtn>
      <ToolBtn title="Sensors" active={s.view.sensors} onClick={() => s.setView({ sensors: !s.view.sensors })}>
        <Eye className="h-4 w-4" />
      </ToolBtn>
      <ToolBtn title="Environment, terrain & lighting" onClick={onEnvSettings}>
        <Sun className="h-4 w-4" />
      </ToolBtn>
      <div className="ml-auto flex items-center gap-2">
        {(s.tool === 'road' || s.tool === 'zone') && (
          <span className="text-xs text-fog-400">
            {s.drawPoints.length} pts · <kbd className="text-fog-200">Enter</kbd> finish · <kbd className="text-fog-200">Esc</kbd> cancel
          </span>
        )}
        {s.tool === 'place' && s.template && <span className="text-xs text-fog-400">Click terrain to place {s.template.label} (Shift: keep placing)</span>}
        {!s.canEdit && <Badge tone="amber">Read-only</Badge>}
        {s.chunkMode && <Badge tone="violet">Streaming {s.loadedChunks.size} chunks</Badge>}
        <span className="readout text-xs text-fog-400" data-testid="object-count">
          {Object.keys(s.objects).length} obj
        </span>
        {s.canEdit && (
          <Button variant={dirty ? 'primary' : 'default'} size="sm" onClick={onSave} loading={s.saving} disabled={!dirty} data-testid="save">
            <Save className="h-3.5 w-3.5" />
            {dirty ? `Save ${dirty}` : 'Saved'}
          </Button>
        )}
      </div>
    </div>
  );
}
