'use client';

import type { CrewMode } from '@marsa/core/enums';
import { Button, Chip, ConfirmButton, Dialog, Textarea, useToast } from '@marsa/ui/legacy';
import { useActionState, useState, useTransition } from 'react';
import {
  confirmRuleAction,
  ignoreRuleAction,
  setCrewModeAction,
  switchRuleAction,
  type ModeState,
  type RuleState,
} from '../actions';

// The crew member page's controls: the mode switch (D9, with a confirm dialog), the learned rules to
// confirm or ignore (D20), and switching a confirmed rule off.

function ActingAs({ name }: { name: string | null }) {
  if (!name) return null;
  return (
    <label className="m-cluster" style={{ gap: 6, fontSize: 12.5 }}>
      <input type="checkbox" name="operatorConfirmed" value="true" required />
      As {name}
    </label>
  );
}

function Outcome({ state }: { state: { error: string | null; done?: string } }) {
  if (state.error)
    return (
      <span className="m-field-error" role="alert">
        {state.error}
      </span>
    );
  if (state.done)
    return (
      <Chip tone="ok" role="status">
        {state.done}
      </Chip>
    );
  return null;
}

export interface ModeOption {
  mode: CrewMode;
  label: string;
  /** Why this mode cannot be chosen by this person ("Ask your operator to activate"). */
  disabledReason?: string;
}

const MODE_TEXT: Record<CrewMode, string> = {
  normal: 'It drafts as usual and what you approve is sent.',
  draft_only: 'It keeps drafting, but approving only marks a draft as copied: nothing is sent.',
  off: 'It stops working until it is switched back on. Nothing it drafted is lost.',
};

export function ModeSwitch({
  roleKey,
  title,
  mode,
  options,
  actingAs,
}: {
  roleKey: string;
  title: string;
  mode: CrewMode;
  options: ModeOption[];
  actingAs: string | null;
}) {
  const [state, action, pending] = useActionState<ModeState, FormData>(setCrewModeAction, { error: null });
  const [chosen, setChosen] = useState<ModeOption | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  return (
    <div className="m-stack" style={{ gap: 8, alignItems: 'flex-end' }}>
      <div className="m-seg" role="group" aria-label={`${title} mode`}>
        {options.map((o) => {
          const on = o.mode === mode;
          return (
            <button
              key={o.mode}
              type="button"
              className={on ? 'is-on' : undefined}
              aria-pressed={on}
              aria-disabled={o.disabledReason && !on ? true : undefined}
              title={o.disabledReason && !on ? o.disabledReason : undefined}
              onClick={() => {
                if (on) return;
                if (o.disabledReason) {
                  setRefused(o.disabledReason);
                  return;
                }
                setRefused(null);
                setChosen(o);
              }}
            >
              {o.label}
            </button>
          );
        })}
      </div>
      {refused ? (
        <span role="status" style={{ fontSize: 12.5, color: 'var(--muted)' }}>
          {refused}
        </span>
      ) : (
        <Outcome state={state} />
      )}
      <Dialog
        open={chosen !== null}
        onClose={() => setChosen(null)}
        title={chosen ? `Set the ${title} to ${chosen.label}?` : ''}
        description={chosen ? MODE_TEXT[chosen.mode] : undefined}
      >
        {chosen ? (
          <form
            action={(fd) => {
              setChosen(null);
              action(fd);
            }}
            className="m-stack"
            style={{ gap: 12 }}
          >
            <input type="hidden" name="roleKey" value={roleKey} />
            <input type="hidden" name="mode" value={chosen.mode} />
            <ActingAs name={actingAs} />
            <div className="m-dialog-actions">
              <Button type="button" variant="ghost" onClick={() => setChosen(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={pending}>
                Set to {chosen.label}
              </Button>
            </div>
          </form>
        ) : null}
      </Dialog>
    </div>
  );
}

/**
 * Runs a rule action and says how it went in a toast: a decided proposal leaves the list when the page
 * refreshes, so a message next to it would vanish with it.
 */
function useRuleAction(run: (prev: RuleState, fd: FormData) => Promise<RuleState>) {
  const { toast } = useToast();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const submit = (fd: FormData) =>
    start(async () => {
      const result = await run({ error: null }, fd);
      setError(result.error);
      if (result.done) toast({ tone: 'ok', title: result.done });
    });
  return { error, submit, pending };
}

/** A proposed rule: the person may reword it before making it a rule, or ignore it for 30 days. */
export function ProposalActions({
  id,
  instruction,
  actingAs,
  canDecide,
}: {
  id: string;
  instruction: string;
  actingAs: string | null;
  canDecide: boolean;
}) {
  const confirm = useRuleAction(confirmRuleAction);
  const ignore = useRuleAction(ignoreRuleAction);
  if (!canDecide)
    return <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>A manager or the owner confirms it</span>;
  const error = confirm.error ?? ignore.error;
  return (
    <div className="m-stack" style={{ gap: 8, alignItems: 'flex-end' }}>
      <div className="m-cluster" style={{ gap: 8, justifyContent: 'flex-end' }}>
        <form action={ignore.submit} className="m-cluster" style={{ gap: 8 }}>
          <input type="hidden" name="id" value={id} />
          <ActingAs name={actingAs} />
          <ConfirmButton
            variant="ghost"
            size="sm"
            loading={ignore.pending}
            title="Ignore this proposal?"
            description={`“${instruction}” will not become a rule.`}
          >
            Ignore
          </ConfirmButton>
        </form>
        <form action={confirm.submit} id={`rule-${id}`} className="m-cluster" style={{ gap: 8 }}>
          <input type="hidden" name="id" value={id} />
          <ActingAs name={actingAs} />
          <Button type="submit" variant="primary" size="sm" loading={confirm.pending}>
            Make it a rule
          </Button>
        </form>
      </div>
      <details style={{ width: '100%' }}>
        <summary style={{ fontSize: 12.5, color: 'var(--muted)', cursor: 'pointer', textAlign: 'right' }}>
          Change the wording
        </summary>
        <Textarea
          form={`rule-${id}`}
          name="instruction"
          defaultValue={instruction}
          rows={2}
          aria-label="Rule wording"
          style={{ marginTop: 8 }}
        />
      </details>
      <Outcome state={{ error }} />
    </div>
  );
}

/** A confirmed rule switched off or on again. */
export function RuleSwitch({
  id,
  active,
  title,
  actingAs,
}: {
  id: string;
  active: boolean;
  title: string;
  actingAs: string | null;
}) {
  const { error, submit, pending } = useRuleAction(switchRuleAction);
  return (
    <form action={submit} className="m-cluster" style={{ gap: 8, justifyContent: 'flex-end' }}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="active" value={active ? 'false' : 'true'} />
      <ActingAs name={actingAs} />
      <Outcome state={{ error }} />
      <Button
        type="submit"
        variant="ghost"
        size="sm"
        loading={pending}
        aria-label={`${active ? 'Switch off' : 'Switch on'}: ${title}`}
      >
        {active ? 'Switch off' : 'Switch on'}
      </Button>
    </form>
  );
}
