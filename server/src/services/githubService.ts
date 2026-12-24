import type { SourceFileInput } from '../../../shared/types.js';
import type { CoverageMetadata, RepositoryMetadata } from '../../../shared/types.js';
import type { GitHubConfig } from '../config.js';
import { HttpError } from '../middleware/errorHandler.js';
import { type GitHubTreeEntryInput, selectRepositoryFiles } from '../utils/repoFilter.js';
import { parseGitHubRepoInput } from '../validators/reportSchemas.js';

const GITHUB_API_ORIGIN = 'https://api.github.com';
const MAX_API_METADATA_BYTES = 4 * 1024 * 1024;
const MAX_BLOB_RESPONSE_BYTES = 1024 * 1024;

interface GitHubRateLimitSnapshot {
  remaining?: number;
  limit?: number;
  resetAt?: string;
}

interface GitHubRepoApiResponse {
  name: string;
  private: boolean;
  default_branch: string;
  language: string | null;
  description: string | null;
  html_url: string;
  owner: { login: string };
}

interface GitHubBranchApiResponse {
  commit: { sha: string };
}

interface GitHubTreeApiResponse {
  sha: string;
  truncated?: boolean;
  tree: GitHubTreeEntryInput[];
}

interface GitHubBlobApiResponse {
  size: number;
  encoding: string;
  content: string;
}

export interface GitHubFetchResult {
  repository: RepositoryMetadata;
  files: SourceFileInput[];
  coverage: CoverageMetadata;
  warnings: string[];
}

export type FetchLike = typeof fetch;

export interface GitHubServiceDependencies {
  fetchImpl?: FetchLike;
}

function parseRateLimitHeaders(headers: Headers): GitHubRateLimitSnapshot {
  const rawRemaining = headers.get('x-ratelimit-remaining');
  const rawLimit = headers.get('x-ratelimit-limit');
  const rawReset = headers.get('x-ratelimit-reset');

  const remaining = rawRemaining !== null ? Number.parseInt(rawRemaining, 10) : Number.NaN;
  const limit = rawLimit !== null ? Number.parseInt(rawLimit, 10) : Number.NaN;
  const resetEpoch = rawReset !== null ? Number.parseInt(rawReset, 10) : Number.NaN;

  return {
    ...(Number.isInteger(remaining) ? { remaining } : {}),
    ...(Number.isInteger(limit) ? { limit } : {}),
    ...(Number.isInteger(resetEpoch) ? { resetAt: new Date(resetEpoch * 1000).toISOString() } : {}),
  };
}

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  const rawContentLength = response.headers.get('content-length');
  if (rawContentLength !== null) {
    const contentLength = Number.parseInt(rawContentLength, 10);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      throw new HttpError(
        413,
        'UPSTREAM_RESPONSE_TOO_LARGE',
        'GitHub API response exceeded the allowed safety size limit.',
      );
    }
  }

  if (!response.body) {
    return '';
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    if (value) {
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new HttpError(
          413,
          'UPSTREAM_RESPONSE_TOO_LARGE',
          'GitHub API response exceeded the allowed safety size limit.',
        );
      }
      chunks.push(value);
    }
  }

  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
}

function assertGitHubApiUrl(path: string): string {
  const url = new URL(path, GITHUB_API_ORIGIN);
  if (url.origin !== GITHUB_API_ORIGIN) {
    throw new HttpError(400, 'INVALID_REPOSITORY', 'Unexpected GitHub API destination rejected.');
  }
  return url.toString();
}

function buildHeaders(token: string | undefined): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'RepoLens/0.1.0',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

function mapGitHubError(
  status: number,
  rateLimit: GitHubRateLimitSnapshot,
  context: 'repo' | 'branch' | 'tree' | 'blob',
): HttpError {
  if (status === 403 || status === 429) {
    if (rateLimit.remaining === 0 || status === 429) {
      const resetNote = rateLimit.resetAt ? ` Rate limit resets at ${rateLimit.resetAt}.` : '';
      return new HttpError(
        429,
        'GITHUB_RATE_LIMIT',
        `GitHub API rate limit reached.${resetNote} Try the built-in sample or wait before retrying.`,
      );
    }
    return new HttpError(403, 'GITHUB_FORBIDDEN', 'GitHub denied access to this repository.');
  }
  if (status === 404) {
    if (context === 'repo') {
      return new HttpError(
        404,
        'REPOSITORY_NOT_FOUND',
        'Public GitHub repository not found. Check the URL or confirm it is public.',
      );
    }
    if (context === 'branch') {
      return new HttpError(
        400,
        'EMPTY_REPOSITORY',
        'The repository default branch has no readable commits.',
      );
    }
    return new HttpError(404, 'GITHUB_RESOURCE_NOT_FOUND', 'Requested repository revision was not found on GitHub.');
  }
  if (status === 409) {
    return new HttpError(400, 'EMPTY_REPOSITORY', 'The repository is empty and has no commits to analyze.');
  }
  if (status >= 500) {
    return new HttpError(502, 'UPSTREAM_GITHUB_ERROR', 'GitHub API returned an upstream error. Please try again.');
  }
  return new HttpError(502, 'UPSTREAM_GITHUB_ERROR', `Unexpected GitHub API status (${status}).`);
}

export async function runWithConcurrency<T>(
  count: number,
  concurrency: number,
  worker: (index: number) => Promise<T>,
  shouldStop?: () => boolean,
): Promise<Array<T | undefined>> {
  const results = new Array<T | undefined>(count);
  let cursor = 0;

  async function next(): Promise<void> {
    while (cursor < count) {
      if (shouldStop?.()) {
        return;
      }
      const index = cursor;
      cursor += 1;
      results[index] = await worker(index);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, Math.max(count, 1)) }, () => next());
  await Promise.all(workers);
  return results;
}

export function createGitHubService(deps: GitHubServiceDependencies = {}) {
  const fetchImpl = deps.fetchImpl ?? fetch;

  async function fetchGitHubJson<T>(
    apiPath: string,
    config: GitHubConfig,
    signal: AbortSignal,
    maxBytes: number,
    context: 'repo' | 'branch' | 'tree' | 'blob',
    rateLimitRef: { current: GitHubRateLimitSnapshot },
  ): Promise<T> {
    const url = assertGitHubApiUrl(apiPath);
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: 'GET',
        headers: buildHeaders(config.token),
        redirect: 'manual',
        signal,
      });
    } catch (error) {
      if (signal.aborted || (error instanceof Error && error.name === 'AbortError')) {
        throw new HttpError(
          504,
          'GITHUB_TIMEOUT',
          `GitHub repository retrieval timed out after ${Math.round(config.timeoutMs / 1000)}s.`,
        );
      }
      throw new HttpError(502, 'UPSTREAM_GITHUB_ERROR', 'Unable to reach GitHub API.');
    }

    const rateSnapshot = parseRateLimitHeaders(response.headers);
    rateLimitRef.current = { ...rateLimitRef.current, ...rateSnapshot };

    if (response.status >= 300 && response.status < 400) {
      throw new HttpError(
        502,
        'UPSTREAM_REDIRECT_BLOCKED',
        'Unexpected redirect from GitHub API was blocked for safety.',
      );
    }

    if (!response.ok) {
      throw mapGitHubError(response.status, rateLimitRef.current, context);
    }

    const bodyText = await readBoundedText(response, maxBytes);
    try {
      return JSON.parse(bodyText) as T;
    } catch {
      throw new HttpError(502, 'UPSTREAM_GITHUB_ERROR', 'GitHub API returned invalid JSON.');
    }
  }

  async function fetchRepositoryForAnalysis(
    repositoryUrl: string,
    config: GitHubConfig,
  ): Promise<GitHubFetchResult> {
    const normalized = parseGitHubRepoInput(repositoryUrl);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), config.timeoutMs);
    const rateLimitRef: { current: GitHubRateLimitSnapshot } = { current: {} };

    try {
      const repoMeta = await fetchGitHubJson<GitHubRepoApiResponse>(
        `/repos/${encodeURIComponent(normalized.owner)}/${encodeURIComponent(normalized.repo)}`,
        config,
        controller.signal,
        MAX_API_METADATA_BYTES,
        'repo',
        rateLimitRef,
      );

      if (repoMeta.private) {
        throw new HttpError(403, 'PRIVATE_REPOSITORY', 'Private GitHub repositories are not supported.');
      }

      const defaultBranch = repoMeta.default_branch?.trim();
      if (!defaultBranch) {
        throw new HttpError(400, 'EMPTY_REPOSITORY', 'Repository does not expose a default branch.');
      }

      const branchData = await fetchGitHubJson<GitHubBranchApiResponse>(
        `/repos/${encodeURIComponent(repoMeta.owner.login)}/${encodeURIComponent(repoMeta.name)}/branches/${encodeURIComponent(defaultBranch)}`,
        config,
        controller.signal,
        MAX_API_METADATA_BYTES,
        'branch',
        rateLimitRef,
      );

      const commitSha = branchData.commit?.sha?.trim();
      if (!commitSha) {
        throw new HttpError(400, 'EMPTY_REPOSITORY', 'Default branch commit SHA could not be resolved.');
      }

      const treeData = await fetchGitHubJson<GitHubTreeApiResponse>(
        `/repos/${encodeURIComponent(repoMeta.owner.login)}/${encodeURIComponent(repoMeta.name)}/git/trees/${encodeURIComponent(commitSha)}?recursive=1`,
        config,
        controller.signal,
        MAX_API_METADATA_BYTES,
        'tree',
        rateLimitRef,
      );

      const filterResult = selectRepositoryFiles(
        Array.isArray(treeData.tree) ? treeData.tree : [],
        config.maxFiles,
        config.maxFileBytes,
      );

      if (filterResult.supportedSourceFiles === 0) {
        throw new HttpError(
          400,
          'NO_SUPPORTED_FILES',
          'No supported JavaScript or TypeScript (.js, .jsx, .ts, .tsx) files were found in this repository.',
        );
      }

      if (filterResult.selected.length === 0) {
        throw new HttpError(
          413,
          'FILE_SIZE_LIMIT_EXCEEDED',
          `All ${filterResult.supportedSourceFiles} supported source files exceed the ${Math.round(config.maxFileBytes / 1024)} KiB per-file limit.`,
        );
      }

      const files: SourceFileInput[] = [];
      let reservedBytes = 0;
      let totalDownloadedBytes = 0;
      let budgetExceeded = false;
      let skippedByTotalBudget = 0;

      const blobResults = await runWithConcurrency(
        filterResult.selected.length,
        config.concurrency,
        async (index) => {
          const item = filterResult.selected[index];
          if (budgetExceeded || reservedBytes + item.size > config.maxTotalBytes) {
            budgetExceeded = true;
            return null;
          }
          reservedBytes += item.size;

          const blob = await fetchGitHubJson<GitHubBlobApiResponse>(
            `/repos/${encodeURIComponent(repoMeta.owner.login)}/${encodeURIComponent(repoMeta.name)}/git/blobs/${encodeURIComponent(item.sha)}`,
            config,
            controller.signal,
            MAX_BLOB_RESPONSE_BYTES,
            'blob',
            rateLimitRef,
          );

          if (blob.encoding !== 'base64' || typeof blob.content !== 'string') {
            reservedBytes = Math.max(totalDownloadedBytes, reservedBytes - item.size);
            return null;
          }

          const decoded = Buffer.from(blob.content.replace(/\n/g, ''), 'base64');
          reservedBytes += decoded.byteLength - item.size;
          if (decoded.byteLength > config.maxFileBytes) {
            reservedBytes = Math.max(totalDownloadedBytes, reservedBytes - decoded.byteLength);
            filterResult.skippedByReason.oversizedFile += 1;
            if (!filterResult.limitReached.includes(`maxFileBytes=${config.maxFileBytes}`)) {
              filterResult.limitReached.push(`maxFileBytes=${config.maxFileBytes}`);
            }
            return null;
          }

          if (totalDownloadedBytes + decoded.byteLength > config.maxTotalBytes) {
            budgetExceeded = true;
            return null;
          }

          totalDownloadedBytes += decoded.byteLength;
          return {
            path: item.path,
            content: decoded.toString('utf8'),
          };
        },
        () => budgetExceeded || controller.signal.aborted,
      );

      for (const item of blobResults) {
        if (item) {
          files.push(item);
        } else {
          skippedByTotalBudget += 1;
        }
      }

      if (budgetExceeded && skippedByTotalBudget > 0) {
        filterResult.skippedByReason.totalBytesBudget += skippedByTotalBudget;
        if (!filterResult.limitReached.includes(`maxTotalBytes=${config.maxTotalBytes}`)) {
          filterResult.limitReached.push(`maxTotalBytes=${config.maxTotalBytes}`);
        }
      }

      if (files.length === 0) {
        throw new HttpError(
          413,
          'PAYLOAD_BUDGET_EXCEEDED',
          'Eligible source files exceeded the aggregate source retrieval limit.',
        );
      }

      const treeTruncated = Boolean(treeData.truncated);
      if (treeTruncated) {
        filterResult.limitReached.push('githubTreeTruncated');
      }

      const skippedSupported =
        filterResult.skippedByReason.oversizedFile +
        filterResult.skippedByReason.fileCountLimit +
        filterResult.skippedByReason.totalBytesBudget;

      const complete = !treeTruncated && skippedSupported === 0;
      const warnings: string[] = [];
      let partialReason: string | undefined;

      if (!complete) {
        const parts: string[] = [];
        if (treeTruncated) {
          parts.push('GitHub truncated the recursive repository tree');
        }
        if (filterResult.skippedByReason.fileCountLimit > 0) {
          parts.push(
            `${filterResult.skippedByReason.fileCountLimit} file(s) skipped due to maxFiles=${config.maxFiles}`,
          );
        }
        if (filterResult.skippedByReason.oversizedFile > 0) {
          parts.push(
            `${filterResult.skippedByReason.oversizedFile} file(s) skipped exceeding maxFileBytes=${config.maxFileBytes}`,
          );
        }
        if (filterResult.skippedByReason.totalBytesBudget > 0) {
          parts.push(
            `${filterResult.skippedByReason.totalBytesBudget} file(s) skipped due to maxTotalBytes=${config.maxTotalBytes}`,
          );
        }
        partialReason = `Partial coverage (${files.length} of ${filterResult.supportedSourceFiles} supported files analyzed): ${parts.join('; ')}. Unresolved relative imports may reference omitted files.`;
        warnings.push(partialReason);
      }

      const repository: RepositoryMetadata = {
        owner: repoMeta.owner.login,
        name: repoMeta.name,
        fullName: `${repoMeta.owner.login}/${repoMeta.name}`,
        url: normalized.canonicalUrl,
        defaultBranch,
        commitSha,
        primaryLanguage: repoMeta.language ?? null,
        isPrivate: false,
        description: repoMeta.description ?? null,
      };

      const coverage: CoverageMetadata = {
        complete,
        totalTreeEntries: filterResult.totalTreeEntries,
        supportedSourceFiles: filterResult.supportedSourceFiles,
        analyzedFiles: files.length,
        skippedFiles: skippedSupported,
        skippedByReason: filterResult.skippedByReason,
        treeTruncated,
        limitReached: filterResult.limitReached,
        ...(partialReason ? { partialReason } : {}),
        ...(rateLimitRef.current.remaining !== undefined
          ? { rateLimitRemaining: rateLimitRef.current.remaining }
          : {}),
        ...(rateLimitRef.current.limit !== undefined
          ? { rateLimitLimit: rateLimitRef.current.limit }
          : {}),
        ...(rateLimitRef.current.resetAt ? { rateLimitResetAt: rateLimitRef.current.resetAt } : {}),
      };

      return { repository, files, coverage, warnings };
    } finally {
      clearTimeout(timeoutId);
    }
  }

  return { fetchRepositoryForAnalysis };
}
