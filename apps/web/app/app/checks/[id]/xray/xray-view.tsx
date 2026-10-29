'use client';

import type { FieldBox } from '@marsa/core/xray';
import { cx, usePrefersReducedMotion } from '@marsa/ui';
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';

// Document X-ray (FEATURES-WOW §3, design/screens/DocXray): the real pages of the compared documents,
// rendered in the browser with pdf.js, and a box on each field the crew read, where its evidence quote
// sits (stored with the document). Green where the documents agree, amber where they don't; the mismatch
// pulses on both pages, joined by a dashed connector to its "18,400 ≠ 18,040" chip. A beam sweeps each
// page once, then the boxes fade in in reading order. A field without a stored box is listed with
// "location not found" and never drawn. Arrow keys move between fields. On desktop the stage pans by
// click-and-drag and zooms by trackpad pinch (or ctrl + wheel) around the cursor.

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

/** Steps of the zoom buttons; a pinch zooms anywhere between the first and the last. */
const ZOOMS = [100, 110, 125, 150, 200, 250] as const;
const ZMIN = ZOOMS[0];
const ZMAX = ZOOMS[ZOOMS.length - 1]!;
/** A press that moves less than this is a click (picks a box), not a drag. */
const DRAG_SLOP = 4;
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
        const scale = Math.min(
          4,
          (PAPER * (ZMAX / 100) * Math.max(window.devicePixelRatio || 1, 2)) / base.width,
        );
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
  const [zoom, setZoom] = useState<number>(100);
  const [page, setPage] = useState(1);
  const [ratios, setRatios] = useState<Record<string, number>>({});
  const list = useRef<HTMLDivElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  // Where the cursor was on the stage when a pinch changed the zoom, so the same spot stays under it.
  const anchor = useRef<{ x: number; y: number; dx: number; dy: number; k: number } | null>(null);
  const [dragging, setDragging] = useState(false);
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

  const zoomAt = (next: number, x?: number, y?: number) => {
    const z = Math.round(Math.min(ZMAX, Math.max(ZMIN, next)) * 10) / 10;
    if (z === zoom) return;
    const r = stage.current?.getBoundingClientRect();
    const v = wrap.current?.getBoundingClientRect();
    // The buttons zoom around the middle of what is in view.
    const ax = x ?? (v ? v.left + v.width / 2 : undefined);
    const ay = y ?? (v ? v.top + v.height / 2 : undefined);
    anchor.current =
      r && ax !== undefined && ay !== undefined
        ? { x: ax, y: ay, dx: ax - r.left, dy: ay - r.top, k: z / zoom }
        : null;
    setZoom(z);
  };
  const gestureBase = useRef(zoom);
  const pinchBy = useEffectEvent((factor: number, x: number, y: number) => zoomAt(zoom * factor, x, y));
  const pinchStart = useEffectEvent(() => (gestureBase.current = zoom));
  const pinchTo = useEffectEvent((scale: number, x: number, y: number) =>
    zoomAt(gestureBase.current * scale, x, y),
  );

  useLayoutEffect(() => {
    const a = anchor.current;
    const w = wrap.current;
    const r = stage.current?.getBoundingClientRect();
    anchor.current = null;
    if (!a || !w || !r) return;
    w.scrollLeft += r.left + a.dx * a.k - a.x;
    w.scrollTop += r.top + a.dy * a.k - a.y;
  }, [zoom]);

  // A trackpad pinch arrives as a ctrl + wheel event (Chrome, Firefox, Edge) or as gesture events
  // (Safari). Both need a non-passive listener so the browser does not zoom the whole page instead.
  useEffect(() => {
    const w = wrap.current;
    if (!w || variant === 'phone') return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      pinchBy(Math.exp(-dy * 0.01), e.clientX, e.clientY);
    };
    type Gesture = UIEvent & { scale: number; clientX: number; clientY: number };
    const onGestureStart = (e: Event) => {
      e.preventDefault();
      pinchStart();
    };
    const onGestureChange = (e: Event) => {
      e.preventDefault();
      const g = e as Gesture;
      pinchTo(g.scale, g.clientX, g.clientY);
    };
    w.addEventListener('wheel', onWheel, { passive: false });
    w.addEventListener('gesturestart', onGestureStart);
    w.addEventListener('gesturechange', onGestureChange);
    return () => {
      w.removeEventListener('wheel', onWheel);
      w.removeEventListener('gesturestart', onGestureStart);
      w.removeEventListener('gesturechange', onGestureChange);
    };
  }, [variant]);

  // Click-and-drag pans the stage. A press that barely moves stays a click, so boxes can still be picked.
  const drag = useRef<{ id: number; x: number; y: number; left: number; top: number; moved: boolean } | null>(
    null,
  );
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const w = wrap.current;
    if (e.pointerType === 'touch' || e.button !== 0 || !w) return;
    // A press on the stage's own scrollbar is the browser's to handle.
    const r = w.getBoundingClientRect();
    if (
      e.clientX - r.left >= w.clientLeft + w.clientWidth ||
      e.clientY - r.top >= w.clientTop + w.clientHeight
    )
      return;
    drag.current = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      left: w.scrollLeft,
      top: w.scrollTop,
      moved: false,
    };
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    const w = wrap.current;
    if (!d || !w || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved) {
      if (Math.hypot(dx, dy) < DRAG_SLOP) return;
      d.moved = true;
      w.setPointerCapture(e.pointerId);
      setDragging(true);
    }
    w.scrollLeft = d.left - dx;
    w.scrollTop = d.top - dy;
  };
  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    if (wrap.current?.hasPointerCapture(e.pointerId)) wrap.current.releasePointerCapture(e.pointerId);
    setDragging(false);
    // Keep the flag until the click that follows this pointerup has been swallowed.
    if (d.moved) setTimeout(() => (drag.current = null));
    else drag.current = null;
  };
  const swallowDragClick = (e: React.MouseEvent) => {
    if (drag.current?.moved) {
      e.stopPropagation();
      e.preventDefault();
    }
  };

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
              disabled={zoom <= ZMIN}
              onClick={() => zoomAt(ZOOMS.findLast((z) => z < zoom) ?? ZMIN)}
            >
              −
            </button>
            <span className="num">{Math.round(zoom)}%</span>
            <button
              type="button"
              aria-label="Zoom in"
              disabled={zoom >= ZMAX}
              onClick={() => zoomAt(ZOOMS.find((z) => z > zoom) ?? ZMAX)}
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
        <div
          ref={wrap}
          className={cx('xr-stage-wrap', 'pan', dragging && 'grabbing')}
          tabIndex={0}
          role="region"
          aria-label="Document pages"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onClickCapture={swallowDragClick}
          onDragStart={(e) => e.preventDefault()}
        >
          <div className="xr-grid" aria-hidden="true" />
          <div className="xr-glow" aria-hidden="true" />
          <div
            ref={stage}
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
