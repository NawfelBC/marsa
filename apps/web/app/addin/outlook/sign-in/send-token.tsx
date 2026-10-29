'use client';

import { useEffect, useState } from 'react';

/** Hands the token to the task pane and says so; the pane closes this dialog. */
export function SendToken({ token }: { token: string }) {
  const [sent, setSent] = useState(false);
  useEffect(() => {
    let tries = 0;
    const timer = setInterval(() => {
      tries += 1;
      const office = window.Office;
      if (office?.context?.ui) {
        clearInterval(timer);
        void office.onReady().then(() => {
          office.context.ui.messageParent(token);
          setSent(true);
        });
      } else if (tries > 50) clearInterval(timer);
    }, 100);
    return () => clearInterval(timer);
  }, [token]);
  return (
    <main className="app olk-signin">
      <p role="status">{sent ? 'Signed in. You can close this window.' : 'Signing you in to Marsa…'}</p>
    </main>
  );
}
