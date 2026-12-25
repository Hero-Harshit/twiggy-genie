import { NextResponse } from 'next/server';
import { handleRouteError } from '@/lib/auth';
import { getService } from '@/lib/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  _req: Request,
  context: { params: Promise<{ code: string }> },
) {
  try {
    const { code } = await context.params;
    const view = await getService().getGroupOrderByCode(code);
    return NextResponse.json(view);
  } catch (err) {
    return handleRouteError(err);
  }
}
