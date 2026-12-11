export function slugify(s: string): string {
  return (
    s
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'org'
  );
}

/** Express route params are typed as string | string[] in some setups; normalise. */
export function param(v: unknown): string {
  if (typeof v !== 'string' || !v || v.length > 64 || !/^[a-zA-Z0-9_-]+$/.test(v)) return '__invalid__';
  return v;
}
