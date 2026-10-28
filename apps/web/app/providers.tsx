'use client';

import { ToastProvider } from '@marsa/ui/legacy';
import type { ReactNode } from 'react';

export function Providers({ children }: { children: ReactNode }) {
  return <ToastProvider>{children}</ToastProvider>;
}
