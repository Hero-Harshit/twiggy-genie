import { NextResponse } from 'next/server';
import { handleRouteError, requireAuthenticatedUser } from '@/lib/auth';
import { getService } from '@/lib/service';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  try {
    const user = await requireAuthenticatedUser(req);
    const orders = await getService().listOrders(user);
    return NextResponse.json({ orders });
  } catch (err) {
    return handleRouteError(err);
  }
}
