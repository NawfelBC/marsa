'use client';

import { Button, Dialog, Textarea } from '@marsa/ui/legacy';
import { ThumbsDown, ThumbsUp } from 'lucide-react';
import { useActionState, useRef, useState } from 'react';
import { askAction, helpfulAction, type AskState } from './actions';

const initial: AskState = { error: null };

/** The question box (02 §3.13): Enter asks, Shift+Enter starts a new line; a suggestion fills it. */
export function AskBox({
  suggestions,
  size = 'md',
  initial: start = '',
}: {
  suggestions: string[];
  size?: 'md' | 'lg';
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
      size={size}
      action={action}
      pending={pending}
      error={state.error}
    />
  );
}

function AskForm({
  start,
  suggestions,
  size,
  action,
  pending,
  error,
}: {
  start: string;
  suggestions: string[];
  size: 'md' | 'lg';
  action: (fd: FormData) => void;
  pending: boolean;
  error: string | null;
}) {
  const [text, setText] = useState(start);
  const form = useRef<HTMLFormElement>(null);
  return (
    <form ref={form} action={action} className="m-stack" style={{ gap: 10 }} aria-label="Ask a question">
      <Textarea
        name="question"
        aria-label="Your question"
        placeholder="Ask about a procedure, a customer's rules or how we do something"
        rows={size === 'lg' ? 3 : 2}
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
      <div className="m-cluster" style={{ gap: 8, justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <div className="m-cluster" style={{ gap: 6, flexWrap: 'wrap', minWidth: 0 }}>
          {suggestions.map((s) => (
            // A suggestion longer than a phone is wide wraps instead of running off the screen.
            <Button
              key={s}
              size="sm"
              variant="ghost"
              onClick={() => setText(s)}
              style={{ whiteSpace: 'normal', textAlign: 'left', maxWidth: '100%', paddingBlock: 6 }}
            >
              {s}
            </Button>
          ))}
        </div>
        <div className="m-cluster" style={{ gap: 8 }}>
          {error ? (
            <span className="m-field-error" role="alert">
              {error}
            </span>
          ) : pending ? (
            <span className="m-meta" role="status">
              Looking in your documents…
            </span>
          ) : null}
          <Button type="submit" variant="primary" size={size} loading={pending} disabled={!text.trim()}>
            Ask
          </Button>
        </div>
      </div>
    </form>
  );
}

/** A numbered source chip: opens the passage the sentence came from. */
export function CitationChip({ n, title, excerpt }: { n: number; title: string; excerpt: string | null }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        size="sm"
        variant="secondary"
        onClick={() => setOpen(true)}
        aria-label={`Source ${n}: ${title}`}
      >
        {n} · {title}
      </Button>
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
    <form action={action} className="m-cluster" style={{ gap: 6 }}>
      <input type="hidden" name="questionId" value={questionId} />
      <span className="m-meta">Was this helpful?</span>
      <Button
        type="submit"
        name="helpful"
        value="yes"
        size="sm"
        variant={value === true ? 'primary' : 'ghost'}
        disabled={pending}
        aria-label="Yes, it helped"
        aria-pressed={value === true}
      >
        <ThumbsUp size={16} aria-hidden="true" />
      </Button>
      <Button
        type="submit"
        name="helpful"
        value="no"
        size="sm"
        variant={value === false ? 'primary' : 'ghost'}
        disabled={pending}
        aria-label="No, it did not help"
        aria-pressed={value === false}
      >
        <ThumbsDown size={16} aria-hidden="true" />
      </Button>
      {state.error ? (
        <span className="m-field-error" role="alert">
          {state.error}
        </span>
      ) : null}
    </form>
  );
}
