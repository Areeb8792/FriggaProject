import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface GitHubConfig {
  token: string | undefined;
  maxFiles: number;
  maxFileBytes: number;
  maxTotalBytes: number;
  concurrency: number;
  timeoutMs: number;
}

export interface ReportRetentionConfig {
  maxReportsPerSession: number;
  reportTtlDays: number;
}

export interface SessionConfig {
  cookieName: string;
  ttlDays: number;
}

export interface RateLimitConfig {
  analyzeMaxRequests: number;
  analyzeWindowMs: number;
  generalMaxRequests: number;
  generalWindowMs: number;
}

export interface AppConfig {
  host: string;
  port: number;
  nodeEnv: string;
  isProduction: boolean;
  mongodbUri: string | undefined;
  clientDistDir: string;
  github: GitHubConfig;
  reports: ReportRetentionConfig;
  session: SessionConfig;
  rateLimit: RateLimitConfig;
}

const DEFAULT_PORT = 3001;

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const defaultClientDistDir = path.resolve(currentDir, '../../client');

function parsePositiveInt(
  rawValue: string | undefined,
  fallback: number,
  min = 1,
  max = Number.MAX_SAFE_INTEGER,
): number {
  if (!rawValue) {
    return fallback;
  }
  const parsed = Number.parseInt(rawValue, 10);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    return fallback;
  }
  return parsed;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const nodeEnv = env.NODE_ENV?.trim() || 'development';
  const rawUri = env.MONGODB_URI?.trim();
  const rawToken = env.GITHUB_TOKEN?.trim();
  const reportTtlDays = parsePositiveInt(env.REPORT_TTL_DAYS, 7, 1, 90);
  const rawCookieName = env.SESSION_COOKIE_NAME?.trim();
  const cookieName =
    rawCookieName && /^[a-zA-Z0-9_-]{3,64}$/.test(rawCookieName) ? rawCookieName : 'repolens_sid';

  return {
    host: env.HOST?.trim() || '127.0.0.1',
    port: parsePositiveInt(env.PORT, DEFAULT_PORT, 1, 65535),
    nodeEnv,
    isProduction: nodeEnv === 'production',
    mongodbUri: rawUri ? rawUri : undefined,
    clientDistDir: defaultClientDistDir,
    github: {
      token: rawToken ? rawToken : undefined,
      maxFiles: parsePositiveInt(env.GITHUB_MAX_FILES, 30, 1, 200),
      maxFileBytes: parsePositiveInt(env.GITHUB_MAX_FILE_BYTES, 131_072, 1024, 1_048_576),
      maxTotalBytes: parsePositiveInt(env.GITHUB_MAX_TOTAL_BYTES, 1_048_576, 4096, 10_485_760),
      concurrency: parsePositiveInt(env.GITHUB_CONCURRENCY, 3, 1, 10),
      timeoutMs: parsePositiveInt(env.GITHUB_TIMEOUT_MS, 25_000, 1000, 120_000),
    },
    reports: {
      maxReportsPerSession: parsePositiveInt(env.MAX_REPORTS_PER_SESSION, 20, 1, 100),
      reportTtlDays,
    },
    session: {
      cookieName,
      ttlDays: reportTtlDays,
    },
    rateLimit: {
      analyzeMaxRequests: parsePositiveInt(env.RATE_LIMIT_ANALYZE_MAX, 20, 1, 1000),
      analyzeWindowMs: parsePositiveInt(env.RATE_LIMIT_ANALYZE_WINDOW_MS, 60_000, 1000, 3_600_000),
      generalMaxRequests: parsePositiveInt(env.RATE_LIMIT_GENERAL_MAX, 120, 1, 10_000),
      generalWindowMs: parsePositiveInt(env.RATE_LIMIT_GENERAL_WINDOW_MS, 60_000, 1000, 3_600_000),
    },
  };
}
