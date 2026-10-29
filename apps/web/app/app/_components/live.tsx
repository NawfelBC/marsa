'use client';

import { CrewEventSchema, type CrewEvent } from '@marsa/core/live';
import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ReactNode,
} from 'react';

// One EventSource per page for the crew's live stream (FEATURES-WOW §0.1). Pages render the latest
// state on the server and pass the event id it was read at (`after`); the stream then applies only what
// happened since. Ids already seen are dropped (a reconnect re-sends a short overlap).

export type LiveStatus = 'connecting' | 'live' | 'reconnecting';

interface LiveApi {
  status: LiveStatus;
  /** The stream's trace code, shown when it is down. */
  trace: string | null;
  subscribe(fn: (e: CrewEvent) => void): () => void;
}

const LiveContext = createContext<LiveApi | null>(null);

export function LiveProvider({ after, children }: { after: number; children: ReactNode }) {
  const [status, setStatus] = useState<LiveStatus>('connecting');
  const [trace, setTrace] = useState<string | null>(null);
  const listeners = useRef(new Set<(e: CrewEvent) => void>());
  // Stable, so subscribers do not re-subscribe on every status change.
  const [subscribe] = useState(() => (fn: (e: CrewEvent) => void) => {
    listeners.current.add(fn);
    return () => {
      listeners.current.delete(fn);
    };
  });

  useEffect(() => {
    if (typeof EventSource === 'undefined') return;
    const seen = new Set<string>();
    const source = new EventSource(`/api/live?after=${after}`);
    source.addEventListener('hello', (m) => {
      try {
        setTrace((JSON.parse((m as MessageEvent<string>).data) as { trace?: string }).trace ?? null);
      } catch {
        // a malformed hello only loses the trace code
      }
    });
    source.onopen = () => setStatus('live');
    // The browser reconnects by itself (with Last-Event-ID); until then the page says so.
    source.onerror = () => setStatus('reconnecting');
    source.onmessage = (m: MessageEvent<string>) => {
      let parsed: CrewEvent;
      try {
        const result = CrewEventSchema.safeParse(JSON.parse(m.data));
        if (!result.success) return;
        parsed = result.data;
      } catch {
        return;
      }
      // Already in the server-rendered state, or already applied before a reconnect.
      if (Number(parsed.id) <= after || seen.has(parsed.id)) return;
      seen.add(parsed.id);
      if (seen.size > 2000) seen.delete(seen.values().next().value!);
      setStatus('live');
      for (const fn of listeners.current) fn(parsed);
    };
    return () => source.close();
  }, [after]);

  return <LiveContext.Provider value={{ status, trace, subscribe }}>{children}</LiveContext.Provider>;
}

/** Calls `handler` for every new crew event (latest handler, one subscription). */
export function useCrewEvents(handler: (e: CrewEvent) => void): void {
  const ctx = useContext(LiveContext);
  const onEvent = useEffectEvent(handler);
  const subscribe = ctx?.subscribe;
  useEffect(() => subscribe?.((e) => onEvent(e)), [subscribe]);
}

export function useLiveStatus(): { status: LiveStatus; trace: string | null } {
  const ctx = useContext(LiveContext);
  return { status: ctx?.status ?? 'connecting', trace: ctx?.trace ?? null };
}
