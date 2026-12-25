import { NextResponse } from 'next/server';
import { updateProfileSchema } from '@twiggy/core';
import { handleRouteError, requireAuthenticatedUser } from '@/lib/auth';
import { getService } from '@/lib/service';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  try {
    const user = await requireAuthenticatedUser(req);
    return NextResponse.json({ user });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function PATCH(req: Request) {
  try {
    const user = await requireAuthenticatedUser(req);
    const body = await req.json();
    const parsed = updateProfileSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'VALIDATION_ERROR', issues: parsed.error.flatten() },
        { status: 400 },
      );
    }
    const updated = await getService().updateProfile(user.id, parsed.data);
    return NextResponse.json({ user: updated });
  } catch (err) {
    return handleRouteError(err);
  }
}
