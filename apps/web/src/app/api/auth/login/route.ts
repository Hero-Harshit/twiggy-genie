import { NextResponse } from 'next/server';
import { loginSchema } from '@twiggy/core';
import { attachAuthCookie, handleRouteError } from '@/lib/auth';
import { getService } from '@/lib/service';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  try {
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
