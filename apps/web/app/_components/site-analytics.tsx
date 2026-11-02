'use client';
import posthog from 'posthog-js';
import { useEffect } from 'react';
import { resolveInternalVisitor, withoutInternalParam } from '@/lib/internal-visitor';

// Visitor analytics for the marketing pages only (PostHog EU cloud, B164). Cookieless: nothing is
// stored in the browser, so the privacy policy's cookie line stays true. On its own host (the static
// marketing site) events go straight to PostHog EU, which the CSP allows there; on one host they go
// through /ingest (next.config.ts), so connect-src stays 'self' and ad blockers let them through.
// Browsers marked with ?internal=1 (lib/internal-visitor.ts, B165) send `internal: true` on every event,
// which the PostHog project's internal-user filter hides.
export function SiteAnalytics({ projectKey, apiHost }: { projectKey: string; apiHost: string }) {
  useEffect(() => {
    let storage: Storage | null = null;
    try {
      storage = window.localStorage;
    } catch {
      // Blocked site data: resolveInternalVisitor copes with no storage.
    }
    const internal = resolveInternalVisitor(window.location.search, storage);
    // Before init, so the first pageview's URL has no marker in it.
    const clean = withoutInternalParam(window.location.href);
    if (clean) window.history.replaceState(window.history.state, '', clean);

    // A second init (React strict mode in development) is ignored by posthog-js.
    posthog.init(projectKey, {
      api_host: apiHost,
      ui_host: 'https://eu.posthog.com',
      cookieless_mode: 'always',
      disable_session_recording: true,
      disable_surveys: true,
      disable_external_dependency_loading: true,
      advanced_disable_flags: true,
      before_send: (event) => {
        if (event && internal) event.properties = { ...event.properties, internal: true };
        return event;
      },
    });
  }, [projectKey, apiHost]);
  return null;
}
