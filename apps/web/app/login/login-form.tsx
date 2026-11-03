'use client';

import { Button, Input, Label } from '@marsa/ui';
import { useActionState, useId } from 'react';
import { AuthNotice } from '../_components/auth-notice';
import { InlineValidity } from '../_components/inline-validity';
import { usePageLoad } from '../_components/use-page-load';
import { demoLoginAction, loginAction, type LoginState } from './actions';

export function LoginForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState<LoginState, FormData>(loginAction, {
    error: null,
    email: '',
  });
  const leaving = usePageLoad(state.redirectTo);
  const passwordId = useId();
  return (
    <form action={action} className="auth-form">
      <InlineValidity />
      <input type="hidden" name="next" value={next} />
      {state.error ? <AuthNotice tone="crit">{state.error}</AuthNotice> : null}
      <Label label="Work email">
        <Input
          type="email"
          name="email"
          autoComplete="username"
          placeholder="you@company.ae"
          required
          defaultValue={state.email}
          autoFocus={!state.email}
        />
      </Label>
      {/* The reset link sits beside the label, outside it, so the field's name stays "Password". */}
      <div className="flbl">
        <span className="auth-label-row">
          <label htmlFor={passwordId}>Password</label>
          <a href="/login/forgot" className="lnk">
            Forgot password?
          </a>
        </span>
        <Input
          id={passwordId}
          type="password"
          name="password"
          autoComplete="current-password"
          placeholder="Your password"
          required
          autoFocus={Boolean(state.email)}
        />
      </div>
      <Button type="submit" variant="primary" size="lg" block loading={pending || leaving}>
        Sign in
      </Button>
    </form>
  );
}

export function DemoLoginForm({ demoKey }: { demoKey: string }) {
  const [state, action, pending] = useActionState<{ redirectTo?: string }, FormData>(demoLoginAction, {});
  const leaving = usePageLoad(state.redirectTo);
  return (
    <form action={action}>
      <input type="hidden" name="key" value={demoKey} />
      <Button type="submit" variant="secondary" size="lg" block loading={pending || leaving}>
        Sign in as Faisal (demo)
      </Button>
    </form>
  );
}
