'use client';
import dynamic from 'next/dynamic';

const HeroScene = dynamic(() => import('@/components/HeroScene'), { ssr: false, loading: () => <div className="h-full w-full bg-blueprint" /> });

export function HeroCanvas() {
  return <HeroScene />;
}
