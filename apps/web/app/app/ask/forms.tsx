'use client';

import { Badge, Button, Dialog, IconButton } from '@marsa/ui';
import { ArrowUp, Plus, ThumbsDown, ThumbsUp } from 'lucide-react';
import { useActionState, useRef, useState } from 'react';
import { askAction, helpfulAction, type AskState } from './actions';

const initial: AskState = { error: null };

/** The question box's id, so "New question" can bring the cursor to it. */
const BOX_ID = 'ask-question';

/** The question box (02 §3.13): Enter asks, Shift+Enter starts a new line; a suggestion fills it. */
export function AskBox({
  suggestions,
  initial: start = '',
}: {
  suggestions: string[];
  /** A question to start from (?q=, the demo's scenario 9). */
  initial?: string;
}) {
  const [state, action, pending] = useActionState(askAction, initial);
  // A new key after each question starts an empty box (the action state has no reset).
  return (
    <AskForm
      key={state.asked ?? 0}
      start={state.asked ? '' : start}
      suggestions={suggestions}
      action={action}
      pending={pending}
      error={state.error}
    />
  );
}

function AskForm({
  start,
  suggestions,
  action,
  pending,
  error,
}: {
  start: string;
  suggestions: string[];
  action: (fd: FormData) => void;
  pending: boolean;
  error: string | null;
}) {
  const [text, setText] = useState(start);
  const form = useRef<HTMLFormElement>(null);
  return (
    <form ref={form} action={action} className="ask-form" aria-label="Ask a question">
      {suggestions.length ? (
        <div className="ask-suggs">
          {suggestions.map((s) => (
            <button key={s} type="button" className="ask-sugg" onClick={() => setText(s)}>
              {s}
            </button>
          ))}
        </div>
      ) : null}
      <div className="ask-box">
        <textarea
          id={BOX_ID}
          aria-label="Your question"
          name="question"
          dir="auto"
          placeholder="Ask about a procedure, a customer or a document…"
          rows={2}
          value={text}
          maxLength={1000}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (text.trim() && !pending) form.current?.requestSubmit();
            }
          }}
        />
        <Button type="submit" variant="primary" loading={pending} disabled={!text.trim()}>
          <ArrowUp size={15} strokeWidth={1.8} aria-hidden="true" />
          Ask
        </Button>
      </div>
      {error ? (
        <span className="ap-err" role="alert">
          {error}
        </span>
      ) : pending ? (
        <span className="meta" role="status">
          Looking in your documents…
        </span>
      ) : null}
    </form>
  );
}

/** The header's "New question": an empty box with the cursor in it. */
export function NewQuestion() {
  return (
    <Button
      variant="secondary"
      onClick={() => {
        const box = document.getElementById(BOX_ID);
        if (!(box instanceof HTMLTextAreaElement)) return;
        box.scrollIntoView({ block: 'nearest' });
        box.focus();
      }}
    >
      <Plus size={15} strokeWidth={1.8} aria-hidden="true" />
      New question
    </Button>
  );
}

/** A numbered source under an answer: its title, kind and opening words; it opens the whole passage. */
export function SourceRow({
  n,
  title,
  kind,
  excerpt,
}: {
  n: number;
  title: string;
  kind: string | null;
  excerpt: string | null;
}) {
  const [open, setOpen] = useState(false);
  const opening = excerpt ? excerpt.replace(/\s+/g, ' ').trim() : null;
  return (
    <>
      <button
        type="button"
        className="ask-src"
        onClick={() => setOpen(true)}
      >
        <span className="ask-cite" aria-hidden="true">
          {n}
        </span>
        <span className="sr-only">Source {n}: </span>
        <span className="ask-src-main">
          <span className="ask-src-head">
            <span className="ask-src-title">{title}</span>
            {kind ? <Badge>{kind}</Badge> : null}
          </span>
          {opening ? (
            <span className="ask-src-quote" dir="auto">
              “{opening.length > 180 ? `${opening.slice(0, 180).trimEnd()}…` : opening}”
            </span>
          ) : (
            <span className="meta">This source was removed after the answer was given.</span>
          )}
        </span>
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title={title} description={`Source ${n}`}>
        <p style={{ margin: 0, whiteSpace: 'pre-line' }} dir="auto">
          {excerpt ?? 'This source was removed after the answer was given.'}
        </p>
      </Dialog>
    </>
  );
}

/** "Was this helpful?" for the person who asked. */
export function Helpful({ questionId, value }: { questionId: string; value: boolean | null }) {
  const [state, action, pending] = useActionState(helpfulAction, initial);
  return (
    <form action={action} className="ask-helpful">
      <input type="hidden" name="questionId" value={questionId} />
      <span className="meta">Was this helpful?</span>
      <IconButton
        type="submit"
        name="helpful"
        value="yes"
        disabled={pending}
        label="Yes, it helped"
        aria-pressed={value === true}
        icon={<ThumbsUp size={15} strokeWidth={1.8} aria-hidden="true" />}
      />
      <IconButton
        type="submit"
        name="helpful"
        value="no"
        disabled={pending}
        label="No, it did not help"
        aria-pressed={value === false}
        icon={<ThumbsDown size={15} strokeWidth={1.8} aria-hidden="true" />}
      />
      {state.error ? (
        <span className="ap-err" role="alert">
          {state.error}
        </span>
      ) : null}
    </form>
  );
}
