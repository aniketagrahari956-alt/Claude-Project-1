import Link from 'next/link';
import type { ReactNode } from 'react';
import { Wordmark } from '@/components/Logo';

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-screen bg-blueprint lg:grid-cols-[1fr_520px]">
      <div className="hidden flex-col justify-between border-r hairline p-10 lg:flex">
        <Link href="/">
          <Wordmark />
        </Link>
        <div className="max-w-md">
          <div className="label text-signal">Twin workspace</div>
          <p className="mt-3 text-2xl font-medium leading-snug text-fog-100">Every model is anchored to real coordinates, every change is audited, every simulation is reproducible from its seed.</p>
        </div>
        <div className="readout text-xs text-fog-500">WGS84 · PostGIS · IDM · SFM</div>
      </div>
      <div className="flex items-center justify-center bg-ink-950/80 p-6">{children}</div>
    </div>
  );
}
