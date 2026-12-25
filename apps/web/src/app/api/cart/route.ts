import { NextResponse } from 'next/server';
import { handleRouteError, requireAuthenticatedUser } from '@/lib/auth';
import { getService } from '@/lib/service';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  try {
    const user = await requireAuthenticatedUser(req);
    const cart = await getService().viewCart(user);
    return NextResponse.json(cart);
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(req: Request) {
  try {
    const user = await requireAuthenticatedUser(req);
    const cart = await getService().clearCart(user);
    return NextResponse.json(cart);
  } catch (err) {
    return handleRouteError(err);
  }
}
