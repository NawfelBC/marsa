import { expect, type Page } from '@playwright/test';
import { E2E_PASSWORD, MAILPIT_URL } from './env';

export const DEMO = {
  faisal: 'faisal@kanzaracargo.ae',
  khalid: 'khalid@kanzaracargo.ae',
  reema: 'reema@kanzaracargo.ae',
  sara: 'sara@kanzaracargo.ae',
  imran: 'imran@kanzaracargo.ae',
  joseph: 'joseph@kanzaracargo.ae',
  operator: 'nawfel@marsa.local',
} as const;

export async function signIn(page: Page, email: string, password = E2E_PASSWORD, next?: string) {
  await page.goto(next ? `/login?next=${encodeURIComponent(next)}` : '/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

/** Signs in and waits until the app has taken over from the sign-in page. */
export async function signedIn(page: Page, email: string, next?: string, password = E2E_PASSWORD) {
  await signIn(page, email, password, next);
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
}

/** Signs out from the More screen (it carries the Sign out button at both widths). */
export async function signOut(page: Page) {
  await page.goto('/app/more');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login/);
}

interface MailpitMessage {
  ID: string;
  Subject: string;
  To: Array<{ Address: string }>;
}

/** Waits for the newest email to `to` whose subject matches, and returns the first link in its text. */
export async function linkFromEmail(to: string, subject: RegExp, pathPrefix: string): Promise<string> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const res = await fetch(`${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`);
    if (res.ok) {
      const body = (await res.json()) as { messages: MailpitMessage[] };
      const message = body.messages.find((m) => subject.test(m.Subject));
      if (message) {
        const full = (await (await fetch(`${MAILPIT_URL}/api/v1/message/${message.ID}`)).json()) as {
          Text: string;
        };
        const match = new RegExp(`https?://[^\\s]+${pathPrefix.replace(/\//g, '\\/')}[^\\s]+`).exec(
          full.Text,
        );
        if (match) return new URL(match[0]).pathname;
      }
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`No email to ${to} matching ${subject}`);
}

export function uniqueEmail(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@e2e.kanzaracargo.ae`;
}

/** Answers the confirmation a ConfirmButton opens, with its confirming button. */
export async function confirmDialog(page: Page, name: string) {
  await page.getByRole('dialog').getByRole('button', { name, exact: true }).click();
}

/**
 * Waits for every finite animation on the page to end (fade-ins, count-ups), so an accessibility check
 * reads the settled frame rather than a colour halfway through a fade. Endless ones (live pulses) are left.
 */
export async function animationsSettled(page: Page) {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
}
