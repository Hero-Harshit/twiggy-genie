import { NextResponse } from 'next/server';
import { evalTokenSchema } from '@twiggy/core';
import { handleRouteError } from '@/lib/auth';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';
import { getService } from '@/lib/service';

export const runtime = 'nodejs';

/**
 * Automated evaluation contract:
 * POST /api/eval/token
 * Body: { diet: "veg"|"jain"|"eggetarian"|"nonveg", allergens: string[], city: string, budget: number }
 * Returns: { token: string }
 */
export async function POST(req: Request) {
  try {
    const rl = checkRateLimit(`eval-token:${getClientIp(req)}`, 60, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'RATE_LIMITED', message: 'Too many token requests. Please retry shortly.' },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } },
      );
    }

    const body = await req.json();
    const parsed = evalTokenSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'VALIDATION_ERROR', issues: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const { token, user } = await getService().createEvalUserAndToken(parsed.data);
    return NextResponse.json({
      token,
      user: {
        id: user.id,
        diet: user.diet,
        allergens: user.allergens,
        city: user.city,
        budget: user.budget,
        address: user.address,
      },
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
