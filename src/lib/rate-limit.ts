import { ApiError } from "./api";
import { isUniqueViolation, prisma } from "./db";

/**
 * Distributed fixed-window rate limiter backed by `RateLimitBucket` in SQLite/PostgreSQL
 * so limits hold across serverless instances, with an in-memory fallback if the DB is
 * temporarily unreachable.
 */
const memoryBuckets = new Map<string, { count: number; resetAt: number }>();

function memoryRateLimit(key: string, limit: number, windowMs: number, nowMs: number): { allowed: boolean; retryAfter: number } {
  const bucket = memoryBuckets.get(key);
  if (!bucket || bucket.resetAt <= nowMs) {
    memoryBuckets.set(key, { count: 1, resetAt: nowMs + windowMs });
    if (memoryBuckets.size > 10_000) pruneExpired(nowMs);
    return { allowed: true, retryAfter: 0 };
  }
  bucket.count++;
  if (bucket.count > limit) return { allowed: false, retryAfter: Math.max(1, Math.ceil((bucket.resetAt - nowMs) / 1000)) };
  return { allowed: true, retryAfter: 0 };
}

function pruneExpired(nowMs: number) {
  for (const [k, b] of memoryBuckets) if (b.resetAt <= nowMs) memoryBuckets.delete(k);
}

export async function rateLimit(key: string, limit: number, windowMs: number, now: Date = new Date()): Promise<{ allowed: boolean; retryAfter: number }> {
  const nowMs = now.getTime();
  const nextReset = new Date(nowMs + windowMs);
  try {
    const reset = await prisma.rateLimitBucket.updateMany({
      where: { key, resetAt: { lte: now } },
      data: { count: 1, resetAt: nextReset },
    });
    if (reset.count === 1) return { allowed: true, retryAfter: 0 };

    try {
      await prisma.rateLimitBucket.create({ data: { key, count: 1, resetAt: nextReset } });
      if (Math.random() < 0.02) {
        prisma.rateLimitBucket.deleteMany({ where: { resetAt: { lte: now } } }).catch(() => undefined);
      }
      return { allowed: true, retryAfter: 0 };
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
    }

    const updated = await prisma.rateLimitBucket.update({
      where: { key },
      data: { count: { increment: 1 } },
    });
    if (updated.resetAt <= now) {
      await prisma.rateLimitBucket.updateMany({
        where: { key, resetAt: { lte: now } },
        data: { count: 1, resetAt: nextReset },
      });
      return { allowed: true, retryAfter: 0 };
    }
    if (updated.count > limit) {
      return { allowed: false, retryAfter: Math.max(1, Math.ceil((updated.resetAt.getTime() - nowMs) / 1000)) };
    }
    return { allowed: true, retryAfter: 0 };
  } catch (err) {
    console.warn("[rate-limit] db fallback to memory", err instanceof Error ? err.message : err);
    return memoryRateLimit(key, limit, windowMs, nowMs);
  }
}

export function clientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  return (fwd?.split(",")[0] || req.headers.get("x-real-ip") || "local").trim();
}

/** Throws a 429 ApiError when the caller exceeds `limit` requests per `windowMs`. */
export async function enforceRateLimit(req: Request, scope: string, limit: number, windowMs = 60_000, id?: string): Promise<void> {
  const { allowed, retryAfter } = await rateLimit(`${scope}:${id ?? clientIp(req)}`, limit, windowMs);
  if (!allowed) throw new ApiError(429, "rate_limited", `Too many requests. Try again in ${retryAfter}s.`);
}

export async function resetRateLimits(): Promise<void> {
  memoryBuckets.clear();
  await prisma.rateLimitBucket.deleteMany().catch(() => undefined);
}
