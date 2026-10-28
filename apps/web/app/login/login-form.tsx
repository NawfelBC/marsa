'use client';

import { Button, Input, Label } from '@marsa/ui/legacy';
import { useActionState } from 'react';
import { AuthNotice } from '../_components/auth-card';
import { usePageLoad } from '../_components/use-page-load';
import { demoLoginAction, loginAction, type LoginState } from './actions';

export function LoginForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState<LoginState, FormData>(loginAction, {
    error: null,
    email: '',
  });
  const leaving = usePageLoad(state.redirectTo);
  return (
    <form action={action} className="m-stack" style={{ gap: 14 }} noValidate>
      <input type="hidden" name="next" value={next} />
      {state.error ? <AuthNotice tone="crit">{state.error}</AuthNotice> : null}
      <Label label="Email">
        <Input
          type="email"
          name="email"
          autoComplete="username"
          required
          defaultValue={state.email}
          autoFocus={!state.email}
        />
      </Label>
      <Label label="Password">
        <Input
          type="password"
          name="password"
          autoComplete="current-password"
          required
          autoFocus={Boolean(state.email)}
        />
      </Label>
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
