'use client';

import { Button, ConfirmButton } from '@marsa/ui';
import { useActionState, type ReactNode } from 'react';
import { sendBriefNowAction } from './whatsapp/actions';
import {
  advanceTimeAction,
  backToGrowthAction,
  resetDemoAction,
  setAiModeAction,
  setReplyPaceAction,
  setCrewPausedAction,
  shiftDemoAction,
  showFullPackageAction,
  type DemoState,
  type ResetState,
} from './actions';

// The demo's control rows (design/screens/Ops "Demo controls", OpsDemo "Controls"): what it does on the
// left, the buttons on the right, and the action's answer under the description.

type Action = (prev: DemoState, formData: FormData) => Promise<DemoState>;

const initial: DemoState = { error: null };

function Row({
  title,
  description,
  state,
  pending,
  busy,
  children,
}: {
  title: string;
  description: string;
  state: DemoState;
  pending: boolean;
  /** Said while the action runs, when it takes a while. */
  busy?: string;
  children: ReactNode;
}) {
  return (
    <div className="ctl">
      <div>
        <b>{title}</b>
        <span className="d">{description}</span>
        {state.error ? (
          <span className="err" role="alert">
            {state.error}
          </span>
        ) : state.done ? (
          <span className="ok-note" role="status">
            {state.done}
          </span>
        ) : pending && busy ? (
          <span className="ok-note" role="status">
            {busy}
          </span>
        ) : null}
      </div>
      {children}
    </div>
  );
}

function useControl(action: Action) {
  return useActionState(action, initial);
}

/** "Reset to canonical state" around today's working day (09 §3.1); the Demo page offers the anchors. */
export function ResetRow() {
  const [state, action, pending] = useActionState<ResetState, FormData>(resetDemoAction, { error: null });
  const shown: DemoState = state.verify
    ? state.verify.ok
      ? { error: null, done: `${state.done ?? 'Reset'} · seed:verify passed` }
      : { error: `seed:verify found ${state.verify.differences.length} differences: open Demo` }
    : state;
  return (
    <form action={action}>
      <input type="hidden" name="when" value="today" />
      <Row
        title="Reset to canonical state"
        description="Re-seeds with today's anchor, then runs seed:verify"
        state={shown}
        pending={pending}
        busy="Wiping and loading the demo, then checking the canonical values…"
      >
        <ConfirmButton
          variant="primary"
          size="sm"
          loading={pending}
          title="Reset the demo tenant?"
          description="Everything in the demo tenant is wiped and seeded again, including approvals, edits and the outbox."
          confirmLabel="Reset"
        >
          Reset demo
        </ConfirmButton>
      </Row>
    </form>
  );
}

/** "Make it today" (09 §3.2). */
export function MakeItTodayRow({ tenantId }: { tenantId: string }) {
  const [state, action, pending] = useControl(shiftDemoAction);
  return (
    <form action={action}>
      <input type="hidden" name="tenantId" value={tenantId} />
      <Row
        title="Make it today"
        description="Shifts every date so the anchor is now, keeps injected data"
        state={state}
        pending={pending}
      >
        <Button type="submit" variant="secondary" size="sm" loading={pending}>
          Shift dates
        </Button>
      </Row>
    </form>
  );
}

/**
 * Two or three choices drawn as a segmented control: the current one is pressed and inert, the others
 * submit the form with their value.
 */
function Choice({
  label,
  name,
  options,
  value,
  pending,
}: {
  label: string;
  name?: string;
  options: Array<{ value: string; label: string }>;
  value: string;
  pending: boolean;
}) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((o) =>
        o.value === value ? (
          <button key={o.value} type="button" className="on" aria-pressed="true">
            {o.label}
          </button>
        ) : (
          <button
            key={o.value}
            type="submit"
            name={name}
            value={o.value}
            aria-pressed="false"
            disabled={pending}
          >
            {o.label}
          </button>
        ),
      )}
    </div>
  );
}

/** Live or offline AI (09 §3.5). */
export function AiModeRow({
  tenantId,
  offline,
  locked,
}: {
  tenantId: string;
  offline: boolean;
  /** AI_OFFLINE_MODE on the server: every demo stays offline. */
  locked: boolean;
}) {
  const [state, action, pending] = useControl(setAiModeAction);
  return (
    <form action={action}>
      <input type="hidden" name="tenantId" value={tenantId} />
      <Row
        title="AI mode"
        description={
          locked
            ? 'Offline for every demo (AI_OFFLINE_MODE=true on this server)'
            : 'Offline replays recorded calls at 60% of their latency, at least 1.5 s'
        }
        state={state}
        pending={pending}
      >
        {locked ? (
          <span className="meta">Offline</span>
        ) : (
          <Choice
            label="AI mode"
            name="mode"
            value={offline ? 'offline' : 'live'}
            pending={pending}
            options={[
              { value: 'live', label: 'Live' },
              { value: 'offline', label: 'Offline' },
            ]}
          />
        )}
      </Row>
    </form>
  );
}

/** How fast the simulated suppliers answer a demo batch of rate requests (M15, B259). */
export function ReplyPaceRow({ tenantId, pace }: { tenantId: string; pace: 'normal' | 'fast' | 'off' }) {
  const [state, action, pending] = useControl(setReplyPaceAction);
  return (
    <form action={action}>
      <input type="hidden" name="tenantId" value={tenantId} />
      <Row
        title="Supplier replies"
        description="After a batch of rate requests is approved, simulated suppliers answer (badged “Simulated reply”)"
        state={state}
        pending={pending}
      >
        <Choice
          label="Supplier replies"
          name="pace"
          value={pace}
          pending={pending}
          options={[
            { value: 'normal', label: '1–3 min' },
            { value: 'fast', label: 'Fast' },
            { value: 'off', label: 'Off' },
          ]}
        />
      </Row>
    </form>
  );
}

/** Growth or Full (09 §3.6): the demo opens on Growth, as the mockups do, then shows what Full adds. */
export function PackageRow({ tenantId, full }: { tenantId: string; full: boolean }) {
  const [state, action, pending] = useControl(full ? backToGrowthAction : showFullPackageAction);
  return (
    <form action={action}>
      <input type="hidden" name="tenantId" value={tenantId} />
      <Row
        title="Package"
        description="Full adds Cost, Credit, Tender and Knowledge"
        state={state}
        pending={pending}
        busy={full ? undefined : 'Hiring the Full crew and pricing the tender…'}
      >
        <Choice
          label="Package"
          value={full ? 'full' : 'growth'}
          pending={pending}
          options={[
            { value: 'growth', label: 'Growth' },
            { value: 'full', label: 'Full' },
          ]}
        />
      </Row>
    </form>
  );
}

/** "Advance time" (09 §3.4): the clock jumps and the scheduled scans run on it. */
export function AdvanceTimeRow({ tenantId, clock }: { tenantId: string; clock?: string }) {
  const [state, action, pending] = useControl(advanceTimeAction);
  const confirm = {
    title: 'Advance the demo clock?',
    description:
      'The clock jumps forward and the follow-up, document and overdue scans run on the new time. Only a reset takes it back.',
  };
  return (
    <form action={action}>
      <input type="hidden" name="tenantId" value={tenantId} />
      <Row
        title="Advance time"
        description={`${clock ? `The demo's clock reads ${clock}. ` : ''}Runs follow-up, chase and overdue scans`}
        state={state}
        pending={pending}
      >
        <div className="ops-btns">
          <ConfirmButton
            variant="secondary"
            size="sm"
            name="hours"
            value="2"
            loading={pending}
            confirmLabel="Advance 2 hours"
            {...confirm}
          >
            +2 h
          </ConfirmButton>
          <ConfirmButton
            variant="secondary"
            size="sm"
            name="hours"
            value="24"
            loading={pending}
            confirmLabel="Advance 1 day"
            {...confirm}
          >
            +1 day
          </ConfirmButton>
          <ConfirmButton
            variant="secondary"
            size="sm"
            name="hours"
            value="48"
            loading={pending}
            confirmLabel="Advance 2 days"
            {...confirm}
          >
            +2 days
          </ConfirmButton>
        </div>
      </Row>
    </form>
  );
}

/** "Send brief now" (09 §3.4): the normal brief pipeline, the once-a-day guard ignored (logged). */
export function SendBriefRow({ tenantId, to }: { tenantId: string; to: string }) {
  const [state, action, pending] = useControl(sendBriefNowAction);
  return (
    <form action={action}>
      <input type="hidden" name="tenantId" value={tenantId} />
      <Row title="Send brief now" description={`To ${to} in the simulator`} state={state} pending={pending}>
        <Button type="submit" variant="secondary" size="sm" loading={pending} aria-label="Send brief now">
          Send
        </Button>
      </Row>
    </form>
  );
}

/** "Pause crew" / "Resume crew" (09 §3.4). */
export function PauseCrewRow({ tenantId, paused }: { tenantId: string; paused: boolean }) {
  const [state, action, pending] = useControl(setCrewPausedAction);
  return (
    <form action={action}>
      <input type="hidden" name="tenantId" value={tenantId} />
      <input type="hidden" name="paused" value={paused ? 'false' : 'true'} />
      <Row
        title="Crew processing"
        description={paused ? 'Paused: new work waits until you resume' : 'Pause all jobs to set up a moment'}
        state={state}
        pending={pending}
      >
        <Button type="submit" variant={paused ? 'primary' : 'ghost'} size="sm" loading={pending}>
          {paused ? 'Resume crew' : 'Pause crew'}
        </Button>
      </Row>
    </form>
  );
}
