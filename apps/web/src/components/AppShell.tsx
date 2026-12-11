'use client';
import clsx from 'clsx';
import { Activity, BarChart3, FolderKanban, Gauge, LogOut, Map, Settings, ShieldCheck, Workflow } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { useAuth } from '@/stores/auth';
import { Wordmark } from './Logo';

const NAV = [
  { href: '/dashboard', label: 'Overview', icon: Gauge },
  { href: '/projects', label: 'Projects', icon: FolderKanban },
  { href: '/map', label: 'GIS Map', icon: Map },
  { href: '/simulations', label: 'Simulations', icon: Workflow },
  { href: '/monitoring', label: 'Monitoring', icon: Activity },
  { href: '/analytics', label: 'Analytics', icon: BarChart3 },
  { href: '/settings', label: 'Settings', icon: Settings },
];

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, logout } = useAuth();
  const items = user?.role === 'ADMIN' ? [...NAV, { href: '/admin', label: 'Admin', icon: ShieldCheck }] : NAV;
  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 flex h-screen w-56 shrink-0 flex-col border-r hairline bg-ink-900">
        <Link href="/dashboard" className="flex h-14 items-center border-b hairline px-4">
          <Wordmark />
        </Link>
        <nav className="flex-1 space-y-0.5 p-2" aria-label="Main">
          {items.map(({ href, label, icon: Icon }) => {
            const active = pathname === href || pathname.startsWith(href + '/');
            return (
              <Link
                key={href}
                href={href}
                className={clsx(
                  'flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm transition',
                  active ? 'bg-signal/10 text-signal' : 'text-fog-400 hover:bg-ink-800 hover:text-fog-100',
                )}
              >
                <Icon className="h-4 w-4" />
                {label}
              </Link>
            );
          })}
        </nav>
        <div className="border-t hairline p-3">
          <div className="truncate text-sm">{user?.name}</div>
          <div className="truncate text-xs text-fog-500">{user?.email}</div>
          <button
            onClick={async () => {
              await logout();
              router.replace('/login');
            }}
            className="mt-2 flex items-center gap-1.5 text-xs text-fog-400 hover:text-rose"
          >
            <LogOut className="h-3.5 w-3.5" /> Sign out
          </button>
        </div>
      </aside>
      <main className="min-w-0 flex-1 bg-ink-950">{children}</main>
    </div>
  );
}

export function PageHeader({ title, subtitle, actions, crumbs }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; crumbs?: { href: string; label: string }[] }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 border-b hairline bg-ink-900/40 px-8 py-5">
      <div>
        {crumbs && (
          <div className="mb-1 flex gap-1.5 text-xs text-fog-500">
            {crumbs.map((c) => (
              <span key={c.href} className="flex gap-1.5">
                <Link href={c.href} className="hover:text-fog-100">
                  {c.label}
                </Link>
                <span>/</span>
              </span>
            ))}
          </div>
        )}
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        {subtitle && <div className="mt-0.5 text-sm text-fog-400">{subtitle}</div>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}
