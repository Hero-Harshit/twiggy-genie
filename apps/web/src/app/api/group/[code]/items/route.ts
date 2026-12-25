import { NextResponse } from 'next/server';
import { z } from 'zod';
import { handleRouteError } from '@/lib/auth';
import { getService } from '@/lib/service';

export const runtime = 'nodejs';

const addItemSchema = z.object({
  memberId: z.string().min(1),
  dishId: z.string().min(1),
  quantity: z.number().int().min(1).max(25).optional(),
});

const removeItemSchema = z.object({
  itemId: z.string().min(1),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ code: string }> },
) {
  try {
    const { code } = await context.params;
    const body = await req.json();
    const parsed = addItemSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'VALIDATION_ERROR', issues: parsed.error.flatten() }, { status: 400 });
    }
    const updated = await getService().addGroupOrderItem(code, parsed.data);
    return NextResponse.json(updated);
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ code: string }> },
) {
  try {
    const { code } = await context.params;
    const body = await req.json();
    const parsed = removeItemSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'VALIDATION_ERROR', issues: parsed.error.flatten() }, { status: 400 });
    }
    const updated = await getService().removeGroupOrderItem(code, parsed.data.itemId);
    return NextResponse.json(updated);
  } catch (err) {
    return handleRouteError(err);
  }
}
