'use client';

import type { FieldBox } from '@marsa/core/xray';
import { cx, usePrefersReducedMotion } from '@marsa/ui';
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';

// Document X-ray (FEATURES-WOW §3, design/screens/DocXray): the real pages of the compared documents,
// rendered in the browser with pdf.js, and a box on each field the crew read, where its evidence quote
// sits (stored with the document). Green where the documents agree, amber where they don't; the mismatch
// pulses on both pages, joined by a dashed connector to its "18,400 ≠ 18,040" chip. A beam sweeps each
// page once, then the boxes fade in in reading order. A field without a stored box is listed with
// "location not found" and never drawn. Arrow keys move between fields.

export interface XrayDoc {
  id: string;
  label: string;
  meta: string;
  fileUrl: string;
  /** The document's pages within its file. */
  pageStart: number;
  pageEnd: number;
}

export interface XrayMark {
  docId: string;
  text: string;
  /** Where the value sits; null when its location was not found. */
  at: Pick<FieldBox, 'page' | 'box'> | null;
}

export interface XrayField {
  id: string;
  label: string;
  note: string;
  state: 'ok' | 'bad';
  marks: XrayMark[];
}

export interface XrayChip {
  fieldId: string;
  text: string;
  note: string | null;
}

const ZOOMS = [75, 90, 100, 110, 125, 150] as const;
const PAPER = 400;
const GAP = 64;
/** Paper height before a page has loaded: A4. */
const A4 = 1.4142;

type PdfDoc = { numPages: number; getPage: (n: number) => Promise<PdfPage> };
type PdfPage = {
  getViewport: (o: { scale: number }) => { width: number; height: number };
  render: (o: { canvasContext: CanvasRenderingContext2D; viewport: unknown }) => { promise: Promise<void> };
};

// One load per file while the page is open; pdf.js comes in only when a page is shown (off the first paint).
const loaded = new Map<string, Promise<PdfDoc>>();
function loadPdf(url: string): Promise<PdfDoc> {
  let p = loaded.get(url);
  if (!p) {
    p = (async () => {
      const res = await fetch(url, { credentials: 'same-origin' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      const { getDocumentProxy } = await import('unpdf');
      return (await getDocumentProxy(bytes)) as unknown as PdfDoc;
    })();
    p.catch(() => loaded.delete(url));
    loaded.set(url, p);
  }
  return p;
}

/** One page of a document as a canvas, sized by the parent; reports the page's aspect ratio. */
function PageCanvas({
  url,
  page,
  label,
  onRatio,
}: {
  url: string;
  page: number;
  label: string;
  onRatio: (ratio: number) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const report = useEffectEvent((ratio: number) => onRatio(ratio));
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const doc = await loadPdf(url);
        const p = await doc.getPage(Math.min(page, doc.numPages));
        const base = p.getViewport({ scale: 1 });
        // Sharp at the largest zoom on a retina screen, without re-rendering on zoom.
        const scale = Math.min(4, (PAPER * 1.5 * Math.max(window.devicePixelRatio || 1, 2)) / base.width);
        const viewport = p.getViewport({ scale });
        const canvas = ref.current;
        const ctx = canvas?.getContext('2d');
        if (!canvas || !ctx || cancelled) return;
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        await p.render({ canvasContext: ctx, viewport }).promise;
        if (cancelled) return;
        report(base.height / base.width);
        setState('ready');
      } catch {
        if (!cancelled) setState('failed');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [url, page]);
  return (
    <>
      <canvas
        ref={ref}
        className={cx('xr-canvas', state === 'ready' && 'on')}
        role="img"
        aria-label={label}
      />
      {state === 'failed' ? <p className="xr-fail meta">This page could not be shown.</p> : null}
    </>
  );
}

export function DocumentXray({
  docs,
  fields,
  chip,
  variant,
}: {
  docs: XrayDoc[];
  fields: XrayField[];
  chip: XrayChip | null;
  variant: 'desktop' | 'phone';
}) {
  const reduced = usePrefersReducedMotion();
  const [picked, setPicked] = useState<string | null>(chip?.fieldId ?? fields[0]?.id ?? null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [onlyProblems, setOnlyProblems] = useState(false);
  const [zoom, setZoom] = useState<(typeof ZOOMS)[number]>(100);
  const [page, setPage] = useState(1);
  const [ratios, setRatios] = useState<Record<string, number>>({});
  const list = useRef<HTMLDivElement>(null);
  const sel = hovered ?? picked;
  const pages = Math.max(1, ...docs.map((d) => d.pageEnd - d.pageStart + 1));
  const matchCount = fields.filter((f) => f.state === 'ok').length;

  const move = useCallback(
    (dir: 1 | -1) => {
      const i = fields.findIndex((f) => f.id === picked);
      const next = fields[Math.max(0, Math.min(fields.length - 1, i < 0 ? 0 : i + dir))];
      if (!next) return;
      setHovered(null);
      setPicked(next.id);
      list.current?.querySelector<HTMLElement>(`[data-field="${CSS.escape(next.id)}"]`)?.focus();
    },
    [fields, picked],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable]')) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
        e.preventDefault();
        move(1);
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
        e.preventDefault();
        move(-1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [move]);

  const width = variant === 'phone' ? null : Math.round((PAPER * zoom) / 100);
  const heightOf = (d: XrayDoc) => (width ?? PAPER) * (ratios[d.id] ?? A4);

  // Boxes per document on the shown page, in reading order (top to bottom, then left to right).
  const boxes = useMemo(
    () =>
      docs.map((d) =>
        fields
          .flatMap((f) =>
            f.marks
              .filter((m) => m.docId === d.id && m.at && m.at.page === d.pageStart + page - 1)
              .map((m) => ({ field: f, box: m.at!.box })),
          )
          .sort((a, b) => a.box[1] - b.box[1] || a.box[0] - b.box[0]),
      ),
    [docs, fields, page],
  );

  // The mismatch connector, in stage pixels: under the papers from one box to the other.
  const conn = useMemo(() => {
    if (!chip || width === null || docs.length < 2) return null;
    const f = fields.find((x) => x.id === chip.fieldId);
    const ends = docs.slice(0, 2).map((d, i) => {
      const m = f?.marks.find((x) => x.docId === d.id && x.at?.page === d.pageStart + page - 1);
      if (!m?.at) return null;
      const [x0, , x1, y1] = m.at.box;
      return { x: i * (width + GAP) + ((x0 + x1) / 2) * width, y: y1 * heightOf(d) + 4 };
    });
    if (!ends[0] || !ends[1]) return null;
    const floor = Math.max(...docs.slice(0, 2).map(heightOf)) + 30;
    const [a, b] = ends as [{ x: number; y: number }, { x: number; y: number }];
    const r = 16;
    return {
      d: `M${a.x} ${a.y} V${floor - r} Q${a.x} ${floor} ${a.x + r} ${floor} H${b.x - r} Q${b.x} ${floor} ${b.x} ${floor - r} V${b.y}`,
      a,
      b,
      // Between the two boxes, so both legs of the connector stay visible.
      chipX: (a.x + b.x) / 2,
      chipY: floor - 14,
      height: floor + 30,
    };
    // heightOf reads ratios and width, both listed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chip, docs, fields, page, ratios, width]);

  const stageWidth = width === null ? null : docs.length * width + (docs.length - 1) * GAP;
  const stageHeight =
    width === null ? null : (conn?.height ?? Math.max(...docs.map(heightOf), width * A4) + 24);

  const paper = (d: XrayDoc, i: number) => {
    const h = heightOf(d);
    return (
      <div
        key={d.id}
        className="xr-paper"
        style={
          width === null
            ? { aspectRatio: `1 / ${ratios[d.id] ?? A4}` }
            : { left: i * (width + GAP), width, height: h }
        }
      >
        <PageCanvas
          url={d.fileUrl}
          page={d.pageStart + page - 1}
          label={`${d.label}, page ${page}`}
          onRatio={(ratio) => setRatios((r) => (r[d.id] === ratio ? r : { ...r, [d.id]: ratio }))}
        />
        {boxes[i]!.map(({ field, box }, n) => {
          const hidden = onlyProblems && field.state === 'ok';
          return (
            <span
              key={`${field.id}-${n}`}
              className={cx(
                'xr-bx',
                field.state,
                hidden && 'hide',
                sel === field.id ? 'sel' : sel && !hidden ? 'dim' : null,
              )}
              style={{
                left: `${box[0] * 100}%`,
                top: `${box[1] * 100}%`,
                width: `${(box[2] - box[0]) * 100}%`,
                height: `${(box[3] - box[1]) * 100}%`,
                ['--d' as string]: reduced ? '0s' : `${1.8 + n * 0.06}s`,
              }}
              onMouseEnter={() => setHovered(field.id)}
              onMouseLeave={() => setHovered(null)}
              onClick={() => setPicked(field.id)}
              aria-hidden="true"
            />
          );
        })}
        {reduced ? null : (
          <span className="xr-beam" style={{ animationDelay: `${0.2 + i * 0.25}s` }} aria-hidden />
        )}
      </div>
    );
  };

  const chipEl = chip ? (
    <div className="xr-chip" role="note" style={conn ? { left: conn.chipX, top: conn.chipY } : undefined}>
      <i aria-hidden="true" />
      <span className="num">{chip.text}</span>
      {chip.note ? <span className="xr-chip-n">· {chip.note}</span> : null}
    </div>
  ) : null;

  const fieldList = (
    <section className="xr-fields" aria-label="Fields compared">
      <div className="xr-fields-h">
        <h2 className="h2">Fields</h2>
        <span className="meta num">
          {matchCount} of {fields.length} match
        </span>
      </div>
      <div className="xr-fl" ref={list} onMouseLeave={() => setHovered(null)}>
        {fields.map((f) => {
          const lost = f.marks.filter((m) => !m.at);
          return (
            <button
              key={f.id}
              type="button"
              data-field={f.id}
              className={cx('xr-fr', sel === f.id && 'on')}
              aria-pressed={picked === f.id}
              onClick={() => setPicked(f.id)}
              onMouseEnter={() => setHovered(f.id)}
              onFocus={() => setPicked(f.id)}
            >
              <span className={cx('xr-d', f.state)} aria-hidden="true" />
              <span className="xr-fr-t">
                <b>{f.label}</b>
                <span>{f.note}</span>
                {lost.length ? (
                  <span className="xr-lost">
                    Location not found
                    {lost.length < f.marks.length
                      ? ` on the ${lost.map((m) => docs.find((d) => d.id === m.docId)?.label ?? 'document').join(', ')}`
                      : ''}
                  </span>
                ) : null}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );

  const toolbar = (
    <div className="xr-tools">
      <div className="cluster" style={{ gap: 10 }}>
        {variant === 'desktop' ? (
          <div className="xr-zoom">
            <button
              type="button"
              aria-label="Zoom out"
              disabled={zoom === ZOOMS[0]}
              onClick={() => setZoom(ZOOMS[Math.max(0, ZOOMS.indexOf(zoom) - 1)]!)}
            >
              −
            </button>
            <span className="num">{zoom}%</span>
            <button
              type="button"
              aria-label="Zoom in"
              disabled={zoom === ZOOMS.at(-1)}
              onClick={() => setZoom(ZOOMS[Math.min(ZOOMS.length - 1, ZOOMS.indexOf(zoom) + 1)]!)}
            >
              +
            </button>
          </div>
        ) : null}
        <div className="seg" role="group" aria-label="Boxes">
          <button
            type="button"
            className={onlyProblems ? undefined : 'on'}
            aria-pressed={!onlyProblems}
            onClick={() => setOnlyProblems(false)}
          >
            Show all boxes
          </button>
          <button
            type="button"
            className={onlyProblems ? 'on' : undefined}
            aria-pressed={onlyProblems}
            onClick={() => setOnlyProblems(true)}
          >
            Only problems
          </button>
        </div>
      </div>
      <div className="xr-legend">
        {variant === 'desktop' ? (
          <>
            <span>
              <i className="xr-key ok" aria-hidden="true" />
              Matches
            </span>
            <span>
              <i className="xr-key bad" aria-hidden="true" />
              Mismatch
            </span>
          </>
        ) : null}
        {pages > 1 ? (
          <span className="cluster" style={{ gap: 4 }}>
            <button
              type="button"
              className="xr-pg"
              aria-label="Previous page"
              disabled={page === 1}
              onClick={() => setPage((p) => p - 1)}
            >
              ‹
            </button>
            <span className="mono">
              Page {page} / {pages}
            </span>
            <button
              type="button"
              className="xr-pg"
              aria-label="Next page"
              disabled={page === pages}
              onClick={() => setPage((p) => p + 1)}
            >
              ›
            </button>
          </span>
        ) : (
          <span className="mono">Page 1 / 1</span>
        )}
      </div>
    </div>
  );

  if (variant === 'phone')
    return (
      <div className="xr-phone">
        {toolbar}
        {docs.map((d, i) => (
          <figure key={d.id} className="xr-fig">
            <figcaption className="meta">
              <b>{d.label}</b>
              {d.meta ? ` · ${d.meta}` : ''}
            </figcaption>
            <div className="xr-stage-wrap phone">{paper(d, i)}</div>
          </figure>
        ))}
        {chipEl}
        {fieldList}
      </div>
    );

  return (
    <div className="xr-main">
      {fieldList}
      <section className="xr-docs" aria-label="Documents">
        {toolbar}
        <div className="xr-stage-wrap" tabIndex={0} role="region" aria-label="Document pages">
          <div className="xr-grid" aria-hidden="true" />
          <div className="xr-glow" aria-hidden="true" />
          <div
            className="xr-stage"
            style={{ width: stageWidth ?? undefined, height: stageHeight ?? undefined }}
          >
            {docs.map(paper)}
            {conn ? (
              <svg
                className={cx('xr-conn', sel && sel !== chip?.fieldId && 'dim')}
                width={stageWidth ?? 0}
                height={stageHeight ?? 0}
                aria-hidden="true"
              >
                <path d={conn.d} />
                <circle cx={conn.a.x} cy={conn.a.y} r={3} />
                <circle cx={conn.b.x} cy={conn.b.y} r={3} />
              </svg>
            ) : null}
            {conn ? chipEl : null}
          </div>
          {!conn && chipEl ? <div className="xr-chip-row">{chipEl}</div> : null}
        </div>
        <div className="xr-docnames meta" style={{ width: stageWidth ?? undefined }}>
          {docs.map((d) => (
            <span key={d.id} style={{ width: width ?? undefined }}>
              <b>{d.label}</b>
              {d.meta ? ` · ${d.meta}` : ''}
            </span>
          ))}
        </div>
      </section>
    </div>
  );
}

/** A small first page with one box marked, for "Also checked". */
export function DocThumb({ doc, box }: { doc: XrayDoc; box: FieldBox['box'] | null }) {
  const [ratio, setRatio] = useState(A4);
  return (
    <div className="xr-mini" style={{ aspectRatio: `1 / ${ratio}` }} aria-hidden="true">
      <PageCanvas url={doc.fileUrl} page={doc.pageStart} label={doc.label} onRatio={setRatio} />
      {box ? (
        <span
          className="xr-bx ok sel still"
          style={{
            left: `${box[0] * 100}%`,
            top: `${box[1] * 100}%`,
            width: `${(box[2] - box[0]) * 100}%`,
            height: `${(box[3] - box[1]) * 100}%`,
          }}
        />
      ) : null}
    </div>
  );
}
