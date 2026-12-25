import { NextResponse } from 'next/server';
import { getAuthenticatedUser, handleRouteError } from '@/lib/auth';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return NextResponse.json({ user: null }, { status: 200 });
    }
    return NextResponse.json({ user });
  } catch (err) {
    return handleRouteError(err);
  }
}
