import type { Metadata } from 'next';
import { AuthFrame } from '../../_components/auth-frame';
import { ForgotForm } from '../password-forms';

export const metadata: Metadata = { title: 'Reset your password' };

export default function ForgotPage() {
  return (
    <AuthFrame
      title="Reset your password"
      sub="We will email you a link to choose a new one."
      after={
        <a href="/login" className="lnk">
          Back to sign in
        </a>
      }
    >
      <ForgotForm />
    </AuthFrame>
  );
}
