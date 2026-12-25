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

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const city = searchParams.get('city') ?? undefined;
    const user = await getAuthenticatedUser(req);

    const effectiveUser: UserProfile = user ?? {
      id: 'anon',
      email: null,
      name: 'Guest',
      city: city || 'Bengaluru',
      address: getCityCoords(city || 'Bengaluru').defaultAddress,
      lat: getCityCoords(city || 'Bengaluru').lat,
      lng: getCityCoords(city || 'Bengaluru').lng,
      diet: (searchParams.get('diet') as UserProfile['diet']) || 'nonveg',
      allergens: [],
      budget: 1000,
      isEvalUser: false,
    };

    const vegParam = searchParams.get('veg') ?? searchParams.get('vegOnly');
    const jainParam = searchParams.get('jain') ?? searchParams.get('jainOnly');

    const results = await getService().searchRestaurants(effectiveUser, {
      city,
      cuisine: searchParams.get('cuisine') ?? undefined,
      query: searchParams.get('q') ?? searchParams.get('query') ?? undefined,
      minRating: parseFiniteNumber(searchParams.get('minRating')),
      maxPrice: parseFiniteNumber(searchParams.get('maxPrice')),
      maxEtaMinutes: parseFiniteNumber(searchParams.get('maxEta')),
      dietOnly: searchParams.get('dietOnly') === 'true',
      vegOnly: vegParam === 'true',
      jainOnly: jainParam === 'true',
      openOnly: searchParams.get('openOnly') === 'true',
      limit: parseFiniteNumber(searchParams.get('limit')) ?? 30,
    });

    return NextResponse.json({ restaurants: results, count: results.length });
  } catch (err) {
    return handleRouteError(err);
  }
}
