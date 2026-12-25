import { NextResponse } from 'next/server';
import { z } from 'zod';
import { handleRouteError, requireAuthenticatedUser } from '@/lib/auth';
import { getService } from '@/lib/service';

export const runtime = 'nodejs';

const placeSchema = z.object({
  confirm_high_value: z.boolean().optional(),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ code: string }> },
) {
  try {
    const user = await requireAuthenticatedUser(req);
    const { code } = await context.params;
    const body = await req.json().catch(() => ({}));
    const parsed = placeSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'VALIDATION_ERROR', issues: parsed.error.flatten() }, { status: 400 });
    }
    const placed = await getService().placeGroupOrder(user, code, parsed.data);
    return NextResponse.json(placed);
  } catch (err) {
    return handleRouteError(err);
  }
}
