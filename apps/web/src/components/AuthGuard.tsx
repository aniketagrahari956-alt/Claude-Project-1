'use client';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { useAuth } from '@/stores/auth';
import { Spinner } from './ui';

export function AuthGuard({ children }: { children: ReactNode }) {
  const { status, load } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (status === 'unknown') void load();
  }, [status, load]);

  useEffect(() => {
    if (status === 'anonymous') router.replace(`/login?next=${encodeURIComponent(pathname)}`);
  }, [status, router, pathname]);

  useEffect(() => {
    const h = () => useAuth.setState({ status: 'anonymous', user: null });
    window.addEventListener('dt:unauthorized', h);
    return () => window.removeEventListener('dt:unauthorized', h);
  }, []);

  if (status !== 'authenticated') {
    return (
      <div className="flex h-screen items-center justify-center bg-blueprint">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }
  return <>{children}</>;
}
