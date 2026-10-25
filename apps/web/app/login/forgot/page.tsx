import type { Metadata } from 'next';
import { AuthCard } from '../../_components/auth-card';
import { ForgotForm } from '../password-forms';

export const metadata: Metadata = { title: 'Reset your password' };

export default function ForgotPage() {
  return (
    <AuthCard
      title="Reset your password"
      sub="We will email you a link to choose a new one."
      footer={<a href="/login">Back to sign in</a>}
    >
      <ForgotForm />
    </AuthCard>
  );
}
