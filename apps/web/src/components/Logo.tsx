export function Logo({ className = 'h-6 w-6' }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <path d="M16 2 29 9.5v13L16 30 3 22.5v-13z" fill="none" stroke="#2ee6d6" strokeWidth="1.6" />
      <path d="M16 2v28M3 9.5l26 13M29 9.5 3 22.5" stroke="#2ee6d6" strokeWidth="0.8" opacity="0.45" />
      <path d="M16 9 22 12.5v7L16 23l-6-3.5v-7z" fill="#2ee6d6" opacity="0.9" />
    </svg>
  );
}

export function Wordmark() {
  return (
    <span className="flex items-center gap-2">
      <Logo />
      <span className="font-semibold tracking-tight">
        Twin<span className="text-signal">Forge</span>
      </span>
    </span>
  );
}
