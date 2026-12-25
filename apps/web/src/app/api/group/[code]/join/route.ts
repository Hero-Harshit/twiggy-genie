import { NextResponse } from 'next/server';
import { z } from 'zod';
import { DIETS } from '@twiggy/core';
import { getAuthenticatedUser, handleRouteError } from '@/lib/auth';
import { getService } from '@/lib/service';

export const runtime = 'nodejs';

const joinSchema = z.object({
  displayName: z.string().trim().min(1).max(60),
  diet: z.enum(DIETS),
  allergens: z.array(z.string().trim().min(1)).default([]),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ code: string }> },
) {
  try {
    const { code } = await context.params;
    const user = await getAuthenticatedUser(req);
    const body = await req.json();
    const parsed = joinSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'VALIDATION_ERROR', issues: parsed.error.flatten() }, { status: 400 });
    }
    const updated = await getService().joinGroupOrder(code, {
      ...parsed.data,
      userId: user?.id ?? null,
    });
    return NextResponse.json(updated, { status: 201 });
  } catch (err) {
    return handleRouteError(err);
  }
}
