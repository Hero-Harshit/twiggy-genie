import { NextResponse } from 'next/server';
import { clearAuthCookie, getRequestToken, handleRouteError } from '@/lib/auth';
import { getService } from '@/lib/service';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  try {
    const token = await getRequestToken(req);
    if (token) {
      await getService().logout(token);
    }
    const res = NextResponse.json({ ok: true });
    return clearAuthCookie(res, req);
  } catch (err) {
    return handleRouteError(err);
  }
}
