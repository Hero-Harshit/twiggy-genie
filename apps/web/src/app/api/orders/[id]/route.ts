import { NextResponse } from 'next/server';
import { handleRouteError, requireAuthenticatedUser } from '@/lib/auth';
import { getService } from '@/lib/service';

export const runtime = 'nodejs';

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireAuthenticatedUser(req);
    const { id } = await context.params;
    const order = await getService().trackOrder(user, id);
    return NextResponse.json(order);
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireAuthenticatedUser(req);
    const { id } = await context.params;
    const result = await getService().cancelOrder(user, id);
    return NextResponse.json(result);
  } catch (err) {
    return handleRouteError(err);
  }
}
