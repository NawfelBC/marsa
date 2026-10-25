import type { NextAuthConfig } from 'next-auth';
import { checkSession, SESSION_MAX_MS } from './lib/auth-policy';

// The part of the Auth.js configuration that needs no database, shared by the proxy (which refreshes the
// sliding session on every request) and by auth.ts (which adds the providers).

declare module 'next-auth' {
  interface User {
    sessionVersion?: number;
  }
  interface Session {
    sv?: number;
  }
}

/** Our claims inside the Auth.js JWT. */
interface MarsaClaims {
  uid?: string;
  sv?: number;
  authTime?: number;
  lastSeen?: number;
}

export const authConfig = {
  secret: process.env.AUTH_SECRET,
  trustHost: true,
  session: { strategy: 'jwt', maxAge: SESSION_MAX_MS / 1000 },
  pages: { signIn: '/login', error: '/login' },
  providers: [],
  callbacks: {
    async jwt({ token: rawToken, user }) {
      const token = rawToken as typeof rawToken & MarsaClaims;
      const now = Date.now();
      if (user?.id) {
        token.uid = user.id;
        token.sv = user.sessionVersion ?? 1;
        token.authTime = now;
        token.lastSeen = now;
        return token;
      }
      if (!token.uid || token.authTime === undefined || token.lastSeen === undefined) return null;
      const verdict = checkSession({ authTime: token.authTime, lastSeen: token.lastSeen }, now);
      if (!verdict.valid) return null;
      if (verdict.touch) token.lastSeen = now;
      return token;
    },
    async session({ session, token: rawToken }) {
      const token = rawToken as typeof rawToken & MarsaClaims;
      if (token.uid) session.user.id = token.uid;
      session.sv = token.sv;
      return session;
    },
  },
} satisfies NextAuthConfig;
