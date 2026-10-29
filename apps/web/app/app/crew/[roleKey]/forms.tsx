'use client';

import type { CrewMode } from '@marsa/core/enums';
import { Button, ConfirmButton, Dialog, StatusDot, Textarea, cx, useToast } from '@marsa/ui';
import { useActionState, useId, useState, useTransition } from 'react';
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
    <label className="check">
      <input type="checkbox" name="operatorConfirmed" value="true" required />
      As {name}
    </label>
  );
}

function Outcome({ state }: { state: { error: string | null; done?: string } }) {
  if (state.error)
    return (
      <span className="ap-err" role="alert">
        {state.error}
      </span>
    );
  if (state.done)
    return (
      <span role="status">
        <StatusDot tone="ok">{state.done}</StatusDot>
      </span>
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
  phone = false,
}: {
  roleKey: string;
  title: string;
  mode: CrewMode;
  options: ModeOption[];
  actingAs: string | null;
  /** Full width under the phone's status line. */
  phone?: boolean;
}) {
  const [state, action, pending] = useActionState<ModeState, FormData>(setCrewModeAction, { error: null });
  const [chosen, setChosen] = useState<ModeOption | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  return (
    <div className={cx('stack', 'crew-mode', phone && 'phone')}>
      <div className={cx('seg', phone && 'full')} role="group" aria-label={`${title} mode`}>
        {options.map((o) => {
          const on = o.mode === mode;
          return (
            <button
              key={o.mode}
              type="button"
              className={on ? 'on' : undefined}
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
        <span role="status" className="meta">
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
            className="stack"
            style={{ gap: 12 }}
          >
            <input type="hidden" name="roleKey" value={roleKey} />
            <input type="hidden" name="mode" value={chosen.mode} />
            <ActingAs name={actingAs} />
            <div className="dlg-actions">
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
  phone = false,
  compact = false,
}: {
  id: string;
  instruction: string;
  actingAs: string | null;
  canDecide: boolean;
  /** 44 px buttons sharing the card's width (design/screens/PhoneCrewMember). */
  phone?: boolean;
  /** Small buttons with "Make it a rule" as the secondary one (design/screens/Settings' learned rules). */
  compact?: boolean;
}) {
  const confirm = useRuleAction(confirmRuleAction);
  const ignore = useRuleAction(ignoreRuleAction);
  // Unique per copy: the page renders a desktop and a phone card, and the wording must reach its own form.
  const formId = `rule-${id}-${useId().replace(/:/g, '')}`;
  if (!canDecide) return <span className="meta">A manager or the owner confirms it</span>;
  const error = confirm.error ?? ignore.error;
  return (
    <div className={cx('stack', 'crew-decide', phone && 'phone')}>
      <div className="crew-decide-buttons">
        <form action={ignore.submit} className="cluster" style={{ gap: 8 }}>
          <input type="hidden" name="id" value={id} />
          <ActingAs name={actingAs} />
          <ConfirmButton
            variant={phone ? 'secondary' : 'ghost'}
            size={phone ? 'lg' : compact ? 'sm' : 'md'}
            loading={ignore.pending}
            title="Ignore this proposal?"
            description={`“${instruction}” will not become a rule.`}
          >
            Ignore
          </ConfirmButton>
        </form>
        <form action={confirm.submit} id={formId} className="cluster" style={{ gap: 8 }}>
          <input type="hidden" name="id" value={id} />
          <ActingAs name={actingAs} />
          <Button
            type="submit"
            variant={compact ? 'secondary' : 'primary'}
            size={phone ? 'lg' : compact ? 'sm' : 'md'}
            block={phone}
            loading={confirm.pending}
          >
            Make it a rule
          </Button>
        </form>
      </div>
      <details className="crew-wording">
        <summary>Change the wording</summary>
        <Textarea
          form={formId}
          name="instruction"
          defaultValue={instruction}
          rows={2}
          aria-label="Rule wording"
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
    <form action={submit} className="cluster" style={{ gap: 8, justifyContent: 'flex-end' }}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="active" value={active ? 'false' : 'true'} />
      <ActingAs name={actingAs} />
      <Outcome state={{ error }} />
      <Button
        type="submit"
        variant="ghost"
        size="sm"
        loading={pending}
        aria-label={`${active ? 'Turn off' : 'Turn on'}: ${title}`}
      >
        {active ? 'Turn off' : 'Turn on'}
      </Button>
    </form>
  );
}
