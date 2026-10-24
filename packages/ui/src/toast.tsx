'use client';

import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ICON_STROKE } from './icons';

export type ToastTone = 'ok' | 'warn' | 'crit' | 'info' | 'accent';

export interface ToastInput {
  tone?: ToastTone;
  title: string;
  description?: string;
  /** Short trace reference (`MR-XXXX-XXXX`) shown on errors so staff can send it to support. */
  traceCode?: string;
  /** Auto-dismiss delay; errors (crit) stay until dismissed. Default 5 s. */
  durationMs?: number;
}

interface ToastItem extends ToastInput {
  id: number;
}

interface ToastApi {
  toast: (input: ToastInput) => number;
  dismiss: (id: number) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

const ICONS = { ok: CircleCheck, warn: TriangleAlert, crit: CircleAlert, info: Info, accent: Info } as const;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => setItems((current) => current.filter((t) => t.id !== id)), []);
  const toast = useCallback((input: ToastInput) => {
    const id = nextId.current++;
    setItems((current) => [...current, { ...input, id }]);
    return id;
  }, []);
  const api = useMemo(() => ({ toast, dismiss }), [toast, dismiss]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="m-toasts" aria-live="polite">
        {items.map((item) => (
          <ToastView key={item.id} item={item} onDismiss={() => dismiss(item.id)} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function ToastView({ item, onDismiss }: { item: ToastItem; onDismiss: () => void }) {
  const tone = item.tone ?? 'info';
  const sticky = tone === 'crit';
  useEffect(() => {
    if (sticky) return;
    const timer = setTimeout(onDismiss, item.durationMs ?? 5000);
    return () => clearTimeout(timer);
  }, [sticky, item.durationMs, onDismiss]);
  const Glyph = ICONS[tone];
  return (
    <div className="m-toast" role={sticky ? 'alert' : 'status'}>
      <Glyph className={`m-toast-icon--${tone}`} size={18} strokeWidth={ICON_STROKE} aria-hidden="true" />
      <div className="m-toast-main">
        <span className="m-toast-title">{item.title}</span>
        {item.description ? <span className="m-toast-text">{item.description}</span> : null}
        {item.traceCode ? <span className="m-toast-trace m-mono">Reference: {item.traceCode}</span> : null}
      </div>
      <button type="button" className="m-toast-close" aria-label="Dismiss" onClick={onDismiss}>
        <X size={16} strokeWidth={2} aria-hidden="true" />
      </button>
    </div>
  );
}

export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) throw new Error('useToast must be used inside <ToastProvider>');
  return api;
}
