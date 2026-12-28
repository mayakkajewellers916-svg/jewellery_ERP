import { useEffect, useRef } from 'react';

/**
 * Automatically refreshes Supabase-backed module data whenever the user returns
 * to the browser tab or comes back online.
 */
export const useAutoRefresh = (refreshFn: () => void | Promise<void>, enabled = true) => {
  const fnRef = useRef(refreshFn);
  fnRef.current = refreshFn;

  useEffect(() => {
    if (!enabled) return;
    let lastRun = Date.now();

    const trigger = () => {
      const now = Date.now();
      if (now - lastRun < 2000) return;
      lastRun = now;
      try {
        fnRef.current();
      } catch {}
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') trigger();
    };

    window.addEventListener('focus', trigger);
    window.addEventListener('online', trigger);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.removeEventListener('focus', trigger);
      window.removeEventListener('online', trigger);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [enabled]);
};
