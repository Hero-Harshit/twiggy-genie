import { NextResponse } from 'next/server';
import { signupSchema } from '@twiggy/core';
import { attachAuthCookie, handleRouteError } from '@/lib/auth';
import { getService } from '@/lib/service';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  try {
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
