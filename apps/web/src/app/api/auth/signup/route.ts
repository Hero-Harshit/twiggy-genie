import { NextResponse } from 'next/server';
import { signupSchema } from '@twiggy/core';
import { attachAuthCookie, handleRouteError } from '@/lib/auth';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';
import { getService } from '@/lib/service';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  try {
    const rl = checkRateLimit(`auth-signup:${getClientIp(req)}`, 30, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'RATE_LIMITED', message: 'Too many signup attempts. Please wait a minute.' },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } },
      );
    }

    const body = await req.json();
    const parsed = signupSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'VALIDATION_ERROR', issues: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const { token, user } = await getService().signup(parsed.data);
    const res = NextResponse.json({ user, token }, { status: 201 });
    return attachAuthCookie(res, token, req);
  } catch (err) {
    return handleRouteError(err);
  }
}
