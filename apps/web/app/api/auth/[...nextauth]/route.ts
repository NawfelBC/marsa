import type { NextRequest } from 'next/server';
import { handlers } from '@/auth';
import { tracedRoute } from '@/lib/request-context';

// Auth.js callbacks (Microsoft sign-in, sign-out) run inside the request's trace context and are logged.
export const GET = tracedRoute((request: NextRequest) => handlers.GET(request));
export const POST = tracedRoute((request: NextRequest) => handlers.POST(request));
