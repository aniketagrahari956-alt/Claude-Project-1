'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage, get } from './api';

/** Fetches `path` (when non-null) and exposes data/error/loading + reload. */
export function useApi<T>(path: string | null, opts: { refreshMs?: number } = {}) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!!path);
  const seq = useRef(0);

  const load = useCallback(
    async (silent = false) => {
      if (!path) return;
      const id = ++seq.current;
      if (!silent) setLoading(true);
      try {
        const d = await get<T>(path);
        if (id === seq.current) {
          setData(d);
          setError(null);
        }
      } catch (e) {
        if (id === seq.current) setError(errorMessage(e));
      } finally {
        if (id === seq.current) setLoading(false);
      }
    },
    [path],
  );

  useEffect(() => {
    setData(null);
    void load();
  }, [load]);

  useEffect(() => {
    if (!opts.refreshMs || !path) return;
    const t = setInterval(() => void load(true), opts.refreshMs);
    return () => clearInterval(t);
  }, [opts.refreshMs, path, load]);

  return { data, error, loading, reload: load, setData };
}
