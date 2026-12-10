import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { Toaster } from '@/components/ui';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'TwinForge — Digital Twin Platform', template: '%s · TwinForge' },
  description: 'Build, explore, monitor and simulate digital twins of cities, campuses, buildings and infrastructure.',
};

export const viewport: Viewport = { themeColor: '#05080e' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <Toaster />
      </body>
    </html>
  );
}
