'use client';
import posthog from 'posthog-js';
import { useEffect } from 'react';

// Visitor analytics for the marketing pages only (PostHog EU cloud, B164). Cookieless: nothing is
// stored in the browser, so the privacy policy's cookie line stays true. Events go through /ingest on
// our own host (next.config.ts), so the CSP's connect-src stays 'self' and ad blockers let them through.
export function SiteAnalytics({ projectKey }: { projectKey: string }) {
  useEffect(() => {
    // A second init (React strict mode in development) is ignored by posthog-js.
    posthog.init(projectKey, {
      api_host: '/ingest',
      ui_host: 'https://eu.posthog.com',
      cookieless_mode: 'always',
      disable_session_recording: true,
      disable_surveys: true,
      disable_external_dependency_loading: true,
      advanced_disable_flags: true,
    });
  }, [projectKey]);
  return null;
}
