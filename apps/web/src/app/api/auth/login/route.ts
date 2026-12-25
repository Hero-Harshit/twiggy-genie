import { NextResponse } from 'next/server';
import { loginSchema } from '@twiggy/core';
import { attachAuthCookie, handleRouteError } from '@/lib/auth';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';
import { getService } from '@/lib/service';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  try {
    const rl = checkRateLimit(`auth-login:${getClientIp(req)}`, 30, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'RATE_LIMITED', message: 'Too many login attempts. Please wait a minute.' },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } },
      );
    }

    const body = await req.json();
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'VALIDATION_ERROR', issues: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const { token, user } = await getService().login(parsed.data.email, parsed.data.password);
    const res = NextResponse.json({ user, token });
    return attachAuthCookie(res, token, req);
  } catch (err) {
    return handleRouteError(err);
  }
}
