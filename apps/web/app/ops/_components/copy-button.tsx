'use client';

import { Button } from '@marsa/ui';
import { useState } from 'react';

/** Copies a prepared text (a trace as Markdown, a raw output) to the clipboard. */
export function CopyButton({
  text,
  label,
  size = 'md',
  variant = 'secondary',
}: {
  text: string;
  label: string;
  size?: 'sm' | 'md';
  variant?: 'secondary' | 'ghost';
}) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }}
    >
      {copied ? 'Copied' : label}
    </Button>
  );
}
