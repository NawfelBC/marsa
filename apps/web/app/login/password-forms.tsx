'use client';

import { Button, Input, Label } from '@marsa/ui';
import { useActionState } from 'react';
import { AuthNotice } from '../_components/auth-notice';
import { InlineValidity } from '../_components/inline-validity';
import {
  acceptInviteAction,
  requestPasswordResetAction,
  resetPasswordAction,
  type RequestResetState,
  type SetPasswordState,
} from './password-actions';

export function ForgotForm() {
  const [state, action, pending] = useActionState<RequestResetState, FormData>(requestPasswordResetAction, {
    sent: false,
    error: null,
  });
  if (state.sent) {
    return (
      <AuthNotice tone="ok">
        If that email has a Marsa account, we have sent a link to reset the password. It expires in one hour.
      </AuthNotice>
    );
  }
  return (
    <form action={action} className="auth-form">
      <InlineValidity />
      {state.error ? <AuthNotice tone="crit">{state.error}</AuthNotice> : null}
      <Label label="Work email">
        <Input
          type="email"
          name="email"
          autoComplete="username"
          placeholder="you@company.ae"
          required
          autoFocus
        />
      </Label>
      <Button type="submit" variant="primary" size="lg" block loading={pending}>
        Send reset link
      </Button>
    </form>
  );
}

export function SetPasswordForm({ token, mode }: { token: string; mode: 'reset' | 'invite' }) {
  const [state, action, pending] = useActionState<SetPasswordState, FormData>(
    mode === 'invite' ? acceptInviteAction : resetPasswordAction,
    {
      error: null,
    },
  );
  return (
    <form action={action} className="auth-form">
      <InlineValidity />
      <input type="hidden" name="token" value={token} />
      {state.error ? <AuthNotice tone="crit">{state.error}</AuthNotice> : null}
      <Label label="New password" help="At least 10 characters.">
        <Input type="password" name="password" autoComplete="new-password" required autoFocus />
      </Label>
      <Label label="Confirm the password">
        <Input type="password" name="confirm" autoComplete="new-password" required />
      </Label>
      <Button type="submit" variant="primary" size="lg" block loading={pending}>
        {mode === 'invite' ? 'Set password and continue' : 'Save the new password'}
      </Button>
    </form>
  );
}
