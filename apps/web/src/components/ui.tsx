'use client';
import clsx from 'clsx';
import { X, Loader2 } from 'lucide-react';
import { useEffect, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { create } from 'zustand';

export function Button({
  variant = 'default',
  size = 'md',
  loading,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'default' | 'primary' | 'ghost' | 'danger' | 'subtle'; size?: 'sm' | 'md' | 'icon'; loading?: boolean }) {
  return (
    <button
      {...rest}
      disabled={rest.disabled || loading}
      className={clsx(
        'inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline focus-visible:outline-2 focus-visible:outline-signal/70',
        size === 'sm' && 'h-7 px-2.5 text-xs',
        size === 'md' && 'h-9 px-3.5 text-sm',
        size === 'icon' && 'h-8 w-8 text-sm',
        variant === 'primary' && 'bg-signal text-ink-950 hover:bg-[#5ff0e3]',
        variant === 'default' && 'border border-ink-600 bg-ink-750 text-fog-100 hover:border-ink-500 hover:bg-ink-700',
        variant === 'subtle' && 'bg-ink-750/70 text-fog-300 hover:bg-ink-700 hover:text-fog-100',
        variant === 'ghost' && 'text-fog-300 hover:bg-ink-700/70 hover:text-fog-100',
        variant === 'danger' && 'border border-rose/40 bg-rose/10 text-rose hover:bg-rose/20',
        className,
      )}
    >
      {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
      {children}
    </button>
  );
}

export function Field({ label, hint, error, children, className }: { label: string; hint?: string; error?: string; children: ReactNode; className?: string }) {
  return (
    <label className={clsx('block', className)}>
      <span className="label mb-1 block">{label}</span>
      {children}
      {hint && !error && <span className="mt-1 block text-[11px] text-fog-500">{hint}</span>}
      {error && <span className="mt-1 block text-[11px] text-rose">{error}</span>}
    </label>
  );
}

const inputCls =
  'w-full rounded-md border border-ink-600 bg-ink-900 px-2.5 py-1.5 text-sm text-fog-100 placeholder:text-fog-500 outline-none transition focus:border-signal/60 focus:ring-1 focus:ring-signal/30 disabled:opacity-50';

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...rest} className={clsx(inputCls, className)} />;
}
export function Textarea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...rest} className={clsx(inputCls, 'min-h-[72px]', className)} />;
}
export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select {...rest} className={clsx(inputCls, 'appearance-none pr-6', className)}>
      {children}
    </select>
  );
}

/** Number input that commits on blur/enter (avoids NaN states while typing). */
export function NumberInput({ value, onCommit, step = 1, min, max, className, disabled, ...rest }: { value: number; onCommit: (v: number) => void; step?: number; min?: number; max?: number; className?: string; disabled?: boolean; 'aria-label'?: string }) {
  return (
    <input
      {...rest}
      key={value}
      type="number"
      defaultValue={Number.isFinite(value) ? +value.toFixed(4) : ''}
      placeholder={Number.isFinite(value) ? undefined : '—'}
      step={step}
      min={min}
      max={max}
      disabled={disabled}
      className={clsx(inputCls, 'readout px-2 py-1 text-xs', className)}
      onBlur={(e) => {
        if (e.currentTarget.value.trim() === '') return;
        const v = Number(e.currentTarget.value);
        if (Number.isFinite(v) && v !== value) onCommit(min !== undefined || max !== undefined ? Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v)) : v);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
        e.stopPropagation();
      }}
    />
  );
}

export function Badge({ children, tone = 'neutral', className }: { children: ReactNode; tone?: 'neutral' | 'signal' | 'amber' | 'rose' | 'violet' | 'sky' | 'lime'; className?: string }) {
  return (
    <span
      className={clsx(
        'inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider',
        tone === 'neutral' && 'bg-ink-700 text-fog-300',
        tone === 'signal' && 'bg-signal/12 text-signal',
        tone === 'amber' && 'bg-amber/12 text-amber',
        tone === 'rose' && 'bg-rose/12 text-rose',
        tone === 'violet' && 'bg-violet/12 text-violet',
        tone === 'sky' && 'bg-sky/12 text-sky',
        tone === 'lime' && 'bg-lime/12 text-lime',
        className,
      )}
    >
      {children}
    </span>
  );
}

export function StatusDot({ status }: { status: string }) {
  const color = status === 'ONLINE' || status === 'RUNNING' || status === 'COMPLETED' ? 'bg-signal' : status === 'OFFLINE' || status === 'FAILED' ? 'bg-rose' : status === 'PAUSED' || status === 'DEGRADED' ? 'bg-amber' : 'bg-fog-500';
  return <span className={clsx('inline-block h-1.5 w-1.5 rounded-full', color, (status === 'ONLINE' || status === 'RUNNING') && 'pulse-dot')} />;
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={clsx('h-4 w-4 animate-spin text-signal', className)} />;
}

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-950/75 p-4 backdrop-blur-sm" onMouseDown={onClose}>
      <div role="dialog" aria-label={title} className={clsx('panel corner-ticks max-h-[90vh] w-full overflow-auto p-5 shadow-2xl', wide ? 'max-w-3xl' : 'max-w-md')} onMouseDown={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-semibold">{title}</h2>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close">
            <X className="h-4 w-4" />
          </Button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function EmptyState({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-ink-600 px-6 py-12 text-center">
      {icon && <div className="mb-3 text-fog-500">{icon}</div>}
      <div className="font-medium">{title}</div>
      {children && <div className="mt-1 max-w-md text-sm text-fog-400">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Tabs<T extends string>({ value, onChange, tabs }: { value: T; onChange: (v: T) => void; tabs: { id: T; label: ReactNode }[] }) {
  return (
    <div className="flex gap-1 border-b hairline">
      {tabs.map((t) => (
        <button
          key={t.id}
          onClick={() => onChange(t.id)}
          className={clsx('-mb-px border-b-2 px-3 py-2 text-sm transition', value === t.id ? 'border-signal text-fog-100' : 'border-transparent text-fog-400 hover:text-fog-100')}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function Stat({ label, value, unit, sub, tone }: { label: string; value: ReactNode; unit?: string; sub?: ReactNode; tone?: 'signal' | 'amber' | 'rose' | 'violet' }) {
  return (
    <div className="panel px-4 py-3" data-stat={label}>
      <div className="label">{label}</div>
      <div data-stat-value className={clsx('readout mt-1 text-2xl font-semibold', tone === 'signal' && 'text-signal', tone === 'amber' && 'text-amber', tone === 'rose' && 'text-rose', tone === 'violet' && 'text-violet')}>
        {value}
        {unit && <span className="ml-1 text-sm font-normal text-fog-400">{unit}</span>}
      </div>
      {sub && <div className="mt-0.5 text-xs text-fog-500">{sub}</div>}
    </div>
  );
}

/* ─── Toasts ─────────────────────────────────────────────────────────── */

interface Toast {
  id: number;
  tone: 'info' | 'success' | 'error' | 'warning';
  text: string;
}
const useToasts = create<{ toasts: Toast[]; push: (t: Omit<Toast, 'id'>) => void; remove: (id: number) => void }>((set) => ({
  toasts: [],
  push: (t) => {
    const id = Date.now() + Math.random();
    set((s) => ({ toasts: [...s.toasts.slice(-4), { ...t, id }] }));
    setTimeout(() => set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) })), t.tone === 'error' ? 7000 : 3500);
  },
  remove: (id) => set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) })),
}));

export const toast = {
  success: (text: string) => useToasts.getState().push({ tone: 'success', text }),
  error: (text: string) => useToasts.getState().push({ tone: 'error', text }),
  info: (text: string) => useToasts.getState().push({ tone: 'info', text }),
  warning: (text: string) => useToasts.getState().push({ tone: 'warning', text }),
};

export function Toaster() {
  const { toasts, remove } = useToasts();
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-80 flex-col gap-2" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div
          key={t.id}
          onClick={() => remove(t.id)}
          className={clsx(
            'glass pointer-events-auto cursor-pointer rounded-md border-l-2 px-3 py-2 text-sm shadow-lg',
            t.tone === 'success' && 'border-l-signal',
            t.tone === 'error' && 'border-l-rose',
            t.tone === 'warning' && 'border-l-amber',
            t.tone === 'info' && 'border-l-sky',
          )}
        >
          {t.text}
        </div>
      ))}
    </div>
  );
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

export function timeAgo(iso: string | Date | null | undefined): string {
  if (!iso) return '—';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return `${Math.max(0, Math.round(s))}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}
