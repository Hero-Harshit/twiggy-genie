import { NextResponse } from 'next/server';
import { sql } from 'drizzle-orm';
import { getDb } from '@twiggy/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const startedAt = Date.now();
  try {
    await getDb().execute(sql`SELECT 1`);
    return NextResponse.json({
      ok: true,
      db: 'up',
      latencyMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    console.error('[health:error]', err);
    return NextResponse.json(
      {
        ok: false,
        db: 'down',
        error: err instanceof Error ? err.message : 'Database ping failed.',
        timestamp: new Date().toISOString(),
      },
      { status: 503 },
    );
  }
}
