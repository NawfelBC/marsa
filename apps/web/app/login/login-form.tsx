'use client';

import { Button, Input, Label } from '@marsa/ui';
import { useActionState } from 'react';
import { AuthNotice } from '../_components/auth-card';
import { loginAction, type LoginState } from './actions';

export function LoginForm({ next, initialEmail }: { next: string; initialEmail: string }) {
  const [state, action, pending] = useActionState<LoginState, FormData>(loginAction, {
    error: null,
    email: initialEmail,
  });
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
      <Button type="submit" variant="primary" size="lg" block loading={pending}>
        Sign in
      </Button>
    </form>
  );
}
