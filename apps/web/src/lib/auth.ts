import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { TwiggyError, UserProfile, extractBearerToken } from '@twiggy/core';
import { AUTH_COOKIE_NAME, getService } from './service';

export async function getRequestToken(req: Request): Promise<string | null> {
  const bearer = extractBearerToken(req.headers.get('authorization'));
  if (bearer) return bearer;

  const cookieStore = await cookies();
  return cookieStore.get(AUTH_COOKIE_NAME)?.value ?? null;
}

export async function getAuthenticatedUser(req: Request): Promise<UserProfile | null> {
  const token = await getRequestToken(req);
  if (!token) return null;
  return getService().authenticateToken(token);
}

export async function requireAuthenticatedUser(req: Request): Promise<UserProfile> {
  const user = await getAuthenticatedUser(req);
  if (!user) {
    throw new TwiggyError('UNAUTHORIZED', 'Please sign in or provide a valid Bearer token.', undefined, 401);
  }
  return user;
}

export function handleRouteError(err: unknown) {
  if (err instanceof TwiggyError) {
    return NextResponse.json(
      { error: err.code, message: err.message, details: err.details ?? null },
      { status: err.httpStatus },
    );
  }
  if (err instanceof SyntaxError) {
    return NextResponse.json(
      { error: 'INVALID_JSON', message: 'Request body must be valid JSON.' },
      { status: 400 },
    );
  }
  console.error('[api error]', err);
  return NextResponse.json(
    { error: 'INTERNAL_ERROR', message: err instanceof Error ? err.message : 'Unexpected server error.' },
    { status: 500 },
  );
}

export function isHttpsRequest(req?: Request): boolean {
  if (!req) return process.env.NODE_ENV === 'production';
  const proto = req.headers.get('x-forwarded-proto');
  if (proto) return proto.split(',')[0]!.trim() === 'https';
  return req.url.startsWith('https://');
}

export function attachAuthCookie(res: NextResponse, token: string, req?: Request) {
  res.cookies.set(AUTH_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttpsRequest(req),
    path: '/',
    maxAge: 7 * 24 * 60 * 60,
  });
  return res;
}

export function clearAuthCookie(res: NextResponse, req?: Request) {
  res.cookies.set(AUTH_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttpsRequest(req),
    path: '/',
    maxAge: 0,
  });
  return res;
}
