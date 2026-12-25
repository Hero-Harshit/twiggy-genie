import { NextResponse } from 'next/server';
import { z } from 'zod';
import { handleRouteError, requireAuthenticatedUser } from '@/lib/auth';
import { getService } from '@/lib/service';

export const runtime = 'nodejs';

const createSchema = z.object({
  restaurantId: z.string().min(1),
});

export async function GET(req: Request) {
  try {
    const user = await requireAuthenticatedUser(req);
    const groups = await getService().listHostGroupOrders(user);
    return NextResponse.json({ groups });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireAuthenticatedUser(req);
    const body = await req.json();
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'VALIDATION_ERROR', issues: parsed.error.flatten() }, { status: 400 });
    }
    const created = await getService().createGroupOrder(user, parsed.data.restaurantId);
    return NextResponse.json(created, { status: 201 });
  } catch (err) {
    return handleRouteError(err);
  }
}
