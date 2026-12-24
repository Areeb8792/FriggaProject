import { z } from 'zod';
import { HttpError } from '../middleware/errorHandler.js';

const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;
const GITHUB_OWNER_REGEX = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const GITHUB_REPO_REGEX = /^[A-Za-z0-9._-]{1,100}$/;

export interface NormalizedGitHubRepo {
  owner: string;
  repo: string;
  canonicalUrl: string;
}

/**
 * Validates and normalizes `https://github.com/owner/repo[.git][/]` or `owner/repo`.
 * Rejects non-HTTPS schemes, non-github.com hosts, credentials, queries, fragments, and extra path segments.
 */
export function parseGitHubRepoInput(rawInput: string): NormalizedGitHubRepo {
  const trimmed = rawInput.trim();
  if (!trimmed || trimmed.length > 300 || /\s/.test(trimmed)) {
    throw new HttpError(400, 'INVALID_REPOSITORY', 'Enter a valid public GitHub repository.');
  }

  let owner: string;
  let repoSegment: string;

  if (trimmed.includes('://') || trimmed.toLowerCase().startsWith('github.com/')) {
    const candidate = trimmed.toLowerCase().startsWith('github.com/')
      ? `https://${trimmed}`
      : trimmed;

    let parsed: URL;
    try {
      parsed = new URL(candidate);
    } catch {
      throw new HttpError(400, 'INVALID_REPOSITORY', 'Enter a valid public GitHub repository.');
    }

    if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'github.com') {
      throw new HttpError(
        400,
        'INVALID_REPOSITORY',
        'Only public https://github.com/owner/repository URLs are supported.',
      );
    }

    if (parsed.username || parsed.password || parsed.port || parsed.search || parsed.hash) {
      throw new HttpError(
        400,
        'INVALID_REPOSITORY',
        'Repository URL must not include credentials, ports, query strings, or fragments.',
      );
    }

    const segments = parsed.pathname.replace(/\/+$/, '').split('/').filter(Boolean);
    if (segments.length !== 2) {
      throw new HttpError(
        400,
        'INVALID_REPOSITORY',
        'Provide a GitHub repository root URL in the form https://github.com/owner/repository.',
      );
    }

    [owner, repoSegment] = segments;
  } else {
    const segments = trimmed.replace(/\/+$/, '').split('/');
    if (segments.length !== 2) {
      throw new HttpError(
        400,
        'INVALID_REPOSITORY',
        'Enter a public GitHub URL (https://github.com/owner/repository) or owner/repository.',
      );
    }
    [owner, repoSegment] = segments;
  }

  const repo = repoSegment.endsWith('.git') ? repoSegment.slice(0, -4) : repoSegment;
  if (
    !GITHUB_OWNER_REGEX.test(owner) ||
    !GITHUB_REPO_REGEX.test(repo) ||
    repo === '.' ||
    repo === '..'
  ) {
    throw new HttpError(400, 'INVALID_REPOSITORY', 'Enter a valid public GitHub repository.');
  }

  return {
    owner,
    repo,
    canonicalUrl: `https://github.com/${owner}/${repo}`,
  };
}

export const createReportBodySchema = z.discriminatedUnion('source', [
  z
    .object({
      source: z.literal('sample'),
    })
    .strict(),
  z
    .object({
      source: z.literal('github'),
      repositoryUrl: z.string().trim().min(1, 'Repository URL is required.').max(300),
    })
    .strict(),
]);

export const strictObjectIdSchema = z.string().regex(OBJECT_ID_REGEX, 'Invalid report ID.');

export const impactReportIdSchema = z.union([
  z.literal('sample'),
  z.literal('sample-transient'),
  strictObjectIdSchema,
]);

export const reportIdParamsSchema = z
  .object({
    id: strictObjectIdSchema,
  })
  .strict();

export const impactParamsSchema = z
  .object({
    id: impactReportIdSchema,
  })
  .strict();

export const listReportsQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(1000).default(1),
    limit: z.coerce.number().int().min(1).max(20).default(10),
  })
  .strict();

export const impactQuerySchema = z
  .object({
    file: z.string().trim().min(1, 'Query parameter "file" is required.').max(500),
  })
  .strict();
