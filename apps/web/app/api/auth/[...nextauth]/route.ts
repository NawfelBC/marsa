import type { NextRequest } from 'next/server';
import { handlers } from '@/auth';
import { withRequestContext } from '@/lib/request-context';

// Auth.js callbacks (Microsoft sign-in, sign-out) run inside the request's trace context.
export const GET = (request: NextRequest) => withRequestContext(() => handlers.GET(request));
export const POST = (request: NextRequest) => withRequestContext(() => handlers.POST(request));
