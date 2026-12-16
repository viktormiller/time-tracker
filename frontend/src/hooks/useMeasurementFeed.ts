import { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import type { Measurement } from '../lib/measurements';

const POLL_MS = 30_000;

interface Feed {
  timezone: string;
  rows?: Measurement[];
  lastSync?: string;
  checkedAt?: Date;
  failed?: boolean;
}

/** Keep the last good snapshot mounted across polls, including network failures.
 * Validators are in memory and only apply to this instance and time zone. */
export function useMeasurementFeed(timezone: string, enabled = true) {
  const [feed, setFeed] = useState<Feed>();
  const [pending, setPending] = useState(false);
  const manual = useRef<() => void>(() => {});

  useEffect(() => {
    if (!enabled) return;
    let request: AbortController | undefined;
    let interval: number | undefined;
    let etag: string | undefined;

    async function refresh() {
      if (document.hidden || request) return;
      const controller = new AbortController();
      request = controller;
      setPending(true);
      try {
        const { data, status, headers } = await axios.get<Measurement[]>('/api/vtt/measurements', {
          params: { tz: timezone },
          signal: controller.signal,
          timeout: 15_000,
          headers: etag ? { 'If-None-Match': etag } : undefined,
          validateStatus: code => code === 200 || code === 304,
        });
        if (controller.signal.aborted) return;
        const checkedAt = new Date();
        if (status === 304 && etag) {
          setFeed(previous => previous && { ...previous, checkedAt, failed: false });
        } else {
          if (!Array.isArray(data)) throw Error('Unexpected response');
          const received = headers?.['x-vtt-last-sync'];
          const lastSync = typeof received === 'string' && Number.isFinite(Date.parse(received)) ? received : undefined;
          etag = headers?.etag;
          setFeed({ timezone, rows: data, checkedAt, lastSync });
        }
      } catch {
        if (!controller.signal.aborted) {
          setFeed(previous => ({ ...(previous?.timezone === timezone ? previous : {}), timezone, failed: true }));
        }
      } finally {
        if (request === controller) {
          request = undefined;
          setPending(false);
        }
      }
    }

    function stop() {
      window.clearInterval(interval);
      request?.abort();
      request = undefined;
    }

    function onVisibility() {
      stop();
      if (!document.hidden) {
        void refresh();
        interval = window.setInterval(refresh, POLL_MS);
      }
    }

    manual.current = refresh;
    document.addEventListener('visibilitychange', onVisibility);
    onVisibility();
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      stop();
    };
  }, [timezone, enabled]);

  return { feed: enabled && feed?.timezone === timezone ? feed : undefined, pending, refresh: () => manual.current() };
}
