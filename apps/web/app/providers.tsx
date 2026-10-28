'use client';

import { ToastProvider } from '@marsa/ui';
import { ToastProvider as LegacyToastProvider } from '@marsa/ui/legacy';
import type { ReactNode } from 'react';

export function Providers({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      {/* TEMPORARY: screens not yet moved still call the old kit's useToast. */}
      <LegacyToastProvider>{children}</LegacyToastProvider>
    </ToastProvider>
  );
}
