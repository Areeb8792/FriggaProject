import type { Request, RequestHandler } from 'express';
import { HttpError } from './errorHandler.js';

export interface RateLimiterOptions {
  maxRequests: number;
  windowMs: number;
  now?: () => number;
  keyPrefix?: string;
}

interface BucketEntry {
  count: number;
  resetAt: number;
}

const MAX_RATE_LIMIT_BUCKETS = 10_000;

export function createRateLimiter(options: RateLimiterOptions): RequestHandler {
  const now = options.now ?? (() => Date.now());
  const prefix = options.keyPrefix ?? 'rl';
  const buckets = new Map<string, BucketEntry>();

  const pruneExpired = (currentTime: number): void => {
    if (buckets.size >= 500) {
      for (const [key, entry] of buckets.entries()) {
        if (entry.resetAt <= currentTime) {
          buckets.delete(key);
        }
      }
    }
    while (buckets.size >= MAX_RATE_LIMIT_BUCKETS) {
      const oldestKey = buckets.keys().next().value;
      if (oldestKey === undefined) break;
      buckets.delete(oldestKey);
    }
  };

  const resolveClientKeys = (
    req: Request,
    sessionHash: unknown,
    hasExistingSession: unknown,
  ): string[] => {
    const ipKey = `${prefix}:ip:${req.ip || req.socket.remoteAddress || 'unknown'}`;
    if (hasExistingSession === true && typeof sessionHash === 'string' && sessionHash.length > 0) {
      return [ipKey, `${prefix}:sid:${sessionHash}`];
    }
    return [ipKey];
  };

  return (req, res, next) => {
    const currentTime = now();
    pruneExpired(currentTime);

    const keys = resolveClientKeys(req, res.locals.sessionHash, res.locals.hasExistingSession);

    let blockingEntry: BucketEntry | null = null;
    for (const key of keys) {
      const existing = buckets.get(key);
      if (existing && existing.resetAt > currentTime && existing.count >= options.maxRequests) {
        if (!blockingEntry || existing.resetAt > blockingEntry.resetAt) {
          blockingEntry = existing;
        }
      }
    }

    if (blockingEntry) {
      const retryAfterSeconds = Math.max(1, Math.ceil((blockingEntry.resetAt - currentTime) / 1000));
      res.setHeader('Retry-After', String(retryAfterSeconds));
      res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
      res.setHeader('X-RateLimit-Remaining', '0');
      next(
        new HttpError(
          429,
          'RATE_LIMIT_EXCEEDED',
          `Too many requests. Please retry in ${retryAfterSeconds} second(s).`,
        ),
      );
      return;
    }

    let maxUsed = 0;
    for (const key of keys) {
      const existing = buckets.get(key);
      if (!existing || existing.resetAt <= currentTime) {
        buckets.set(key, {
          count: 1,
          resetAt: currentTime + options.windowMs,
        });
        maxUsed = Math.max(maxUsed, 1);
      } else {
        existing.count += 1;
        maxUsed = Math.max(maxUsed, existing.count);
      }
    }

    res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, options.maxRequests - maxUsed)));
    next();
  };
}
