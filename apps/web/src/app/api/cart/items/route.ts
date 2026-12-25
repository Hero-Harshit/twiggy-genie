import { NextResponse } from 'next/server';
import { z } from 'zod';
import { handleRouteError, requireAuthenticatedUser } from '@/lib/auth';
import { getService } from '@/lib/service';

export const runtime = 'nodejs';

const addSchema = z.object({
  dishId: z.string().min(1),
  quantity: z.number().int().min(1).max(50).optional(),
  replaceCart: z.boolean().optional(),
});

const patchSchema = z.object({
  dishId: z.string().min(1),
  quantity: z.number().int().min(0).max(50),
});

export async function POST(req: Request) {
  try {
    const user = await requireAuthenticatedUser(req);
    const body = await req.json();
    const parsed = addSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'VALIDATION_ERROR', issues: parsed.error.flatten() }, { status: 400 });
    }
    const cart = await getService().addToCart(user, parsed.data);
    return NextResponse.json(cart);
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function PATCH(req: Request) {
  try {
    const user = await requireAuthenticatedUser(req);
    const body = await req.json();
    const parsed = patchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'VALIDATION_ERROR', issues: parsed.error.flatten() }, { status: 400 });
    }
    const cart = await getService().updateCartItemQuantity(user, parsed.data.dishId, parsed.data.quantity);
    return NextResponse.json(cart);
  } catch (err) {
    return handleRouteError(err);
  }
}
