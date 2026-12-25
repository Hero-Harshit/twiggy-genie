/**
 * Lightweight in-memory sliding-window rate limiter.
 * Works cleanly on a single instance or warm serverless container without
 * adding external Redis/Supabase overhead.
 */
const buckets = new Map<string, number[]>();

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
  remaining: number;
}

export function getClientIp(req: Request): string {
  const fwd = req.headers.get('x-forwarded-for');
  if (fwd) return fwd.split(',')[0]!.trim();
  return req.headers.get('x-real-ip')?.trim() || 'unknown';
}

export function checkRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number,
  now: number = Date.now(),
): RateLimitResult {
  const cutoff = now - windowMs;
  const timestamps = (buckets.get(key) ?? []).filter((t) => t > cutoff);

  if (timestamps.length >= maxRequests) {
    const oldest = timestamps[0]!;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    buckets.set(key, timestamps);
    return { allowed: false, retryAfterSeconds, remaining: 0 };
  }

  timestamps.push(now);
  buckets.set(key, timestamps);

  // Opportunistic cleanup to keep memory bounded
  if (buckets.size > 2000) {
    for (const [k, vals] of buckets.entries()) {
      const fresh = vals.filter((t) => t > cutoff);
      if (fresh.length === 0) buckets.delete(k);
      else buckets.set(k, fresh);
    }
  }

  return { allowed: true, retryAfterSeconds: 0, remaining: maxRequests - timestamps.length };
}
