import { NextResponse } from 'next/server';
import { getAuthenticatedUser, handleRouteError } from '@/lib/auth';
import { getService } from '@/lib/service';
import { getCityCoords, UserProfile } from '@twiggy/core';

export const runtime = 'nodejs';

function parseFiniteNumber(raw: string | null): number | undefined {
  if (raw === null || raw.trim() === '') return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    const { searchParams } = new URL(req.url);
    const user = await getAuthenticatedUser(req);
    const fallbackCity = 'Bengaluru';

    const effectiveUser: UserProfile = user ?? {
      id: 'anon',
      email: null,
      name: 'Guest',
      city: fallbackCity,
      address: getCityCoords(fallbackCity).defaultAddress,
      lat: getCityCoords(fallbackCity).lat,
      lng: getCityCoords(fallbackCity).lng,
      diet: 'nonveg',
      allergens: [],
      budget: 1000,
      isEvalUser: false,
    };

    const menu = await getService().getMenu(effectiveUser, {
      restaurantId: id,
      query: searchParams.get('q') ?? undefined,
      dietOnly: searchParams.get('dietOnly') === 'true',
      maxPrice: parseFiniteNumber(searchParams.get('maxPrice')),
      minSpice: parseFiniteNumber(searchParams.get('minSpice')),
      maxSpice: parseFiniteNumber(searchParams.get('maxSpice')),
    });

    return NextResponse.json(menu);
  } catch (err) {
    return handleRouteError(err);
  }
}
