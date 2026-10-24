'use client';

import { Upload } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { cx } from './cx';
import { ICON_STROKE } from './icons';

export interface FileDropProps {
  label: ReactNode;
  hint?: ReactNode;
  /** e.g. ".xlsx,.csv" or "application/pdf". */
  accept?: string;
  multiple?: boolean;
  /** Files above this size are rejected before upload (default 25 MB, 04-architecture §11). */
  maxBytes?: number;
  onFiles: (files: File[]) => void;
  onReject?: (message: string) => void;
  disabled?: boolean;
  name?: string;
}

function matchesAccept(file: File, accept: string | undefined): boolean {
  if (!accept) return true;
  const name = file.name.toLowerCase();
  return accept
    .split(',')
    .map((rule) => rule.trim().toLowerCase())
    .some((rule) =>
      rule.startsWith('.')
        ? name.endsWith(rule)
        : rule.endsWith('/*')
          ? file.type.startsWith(rule.slice(0, -1))
          : file.type === rule,
    );
}

/** Drop zone for rate sheets, documents and tenders; also a normal file picker for keyboard users. */
export function FileDrop({
  label,
  hint,
  accept,
  multiple,
  maxBytes = 25 * 1024 * 1024,
  onFiles,
  onReject,
  disabled,
  name,
}: FileDropProps) {
  const [over, setOver] = useState(false);

  const handle = (list: FileList | null) => {
    const files = Array.from(list ?? []);
    if (files.length === 0) return;
    const chosen = multiple ? files : files.slice(0, 1);
    const tooBig = chosen.find((f) => f.size > maxBytes);
    if (tooBig) return onReject?.(`${tooBig.name} is larger than ${Math.round(maxBytes / 1024 / 1024)} MB.`);
    const wrongType = chosen.find((f) => !matchesAccept(f, accept));
    if (wrongType) return onReject?.(`${wrongType.name} is not a supported file type.`);
    onFiles(chosen);
  };

  return (
    <label
      className={cx('m-filedrop', over && 'is-over')}
      aria-disabled={disabled || undefined}
      onDragOver={(event) => {
        event.preventDefault();
        if (!disabled) setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        if (!disabled) handle(event.dataTransfer.files);
      }}
    >
      <Upload size={20} strokeWidth={ICON_STROKE} aria-hidden="true" />
      <strong>{label}</strong>
      {hint ? <span>{hint}</span> : null}
      <input
        className="m-sr"
        type="file"
        name={name}
        accept={accept}
        multiple={multiple}
        disabled={disabled}
        onChange={(event) => {
          handle(event.currentTarget.files);
          event.currentTarget.value = '';
        }}
      />
    </label>
  );
}
