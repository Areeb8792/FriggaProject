import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadConfig } from '../src/config.js';
import { HttpError } from '../src/middleware/errorHandler.js';
import { createGitHubService, type FetchLike } from '../src/services/githubService.js';
import { selectRepositoryFiles } from '../src/utils/repoFilter.js';
import { parseGitHubRepoInput } from '../src/validators/reportSchemas.js';

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
  });
}

function encodeBase64(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64');
}

describe('GitHub URL validation', () => {
  it('accepts valid GitHub URLs and owner/repo shorthand and normalizes them', () => {
    assert.deepEqual(parseGitHubRepoInput('https://github.com/Areeb8792/Alg-eCom'), {
      owner: 'Areeb8792',
      repo: 'Alg-eCom',
      canonicalUrl: 'https://github.com/Areeb8792/Alg-eCom',
    });
    assert.deepEqual(parseGitHubRepoInput('https://github.com/Areeb8792/Alg-eCom/'), {
      owner: 'Areeb8792',
      repo: 'Alg-eCom',
      canonicalUrl: 'https://github.com/Areeb8792/Alg-eCom',
    });
    assert.deepEqual(parseGitHubRepoInput('https://github.com/Areeb8792/Alg-eCom.git'), {
      owner: 'Areeb8792',
      repo: 'Alg-eCom',
      canonicalUrl: 'https://github.com/Areeb8792/Alg-eCom',
    });
    assert.deepEqual(parseGitHubRepoInput('Areeb8792/Alg-eCom'), {
      owner: 'Areeb8792',
      repo: 'Alg-eCom',
      canonicalUrl: 'https://github.com/Areeb8792/Alg-eCom',
    });
  });

  it('rejects invalid hosts, non-HTTPS protocols, deep paths, and malformed inputs', () => {
    const invalidInputs = [
      '',
      '   ',
      'http://github.com/owner/repo',
      'https://gitlab.com/owner/repo',
      'https://api.github.com/repos/owner/repo',
      'https://github.com/owner',
      'https://github.com/owner/repo/tree/main',
      'https://user:pass@github.com/owner/repo',
      'https://github.com/owner/repo?tab=readme',
      'https://github.com/owner/repo#section',
      'https://github.com/-bad/repo',
      'https://github.com/owner/..',
      'javascript:alert(1)',
    ];

    for (const input of invalidInputs) {
      assert.throws(
        () => parseGitHubRepoInput(input),
        (error) => error instanceof HttpError && error.statusCode === 400 && error.code === 'INVALID_REPOSITORY',
        `Expected INVALID_REPOSITORY for "${input}"`,
      );
    }
  });
});

describe('GitHub repository filtering & ingestion', () => {
  it('resolves default branch, pins commit SHA, filters excluded paths, and respects bounded concurrency', async () => {
    const requestedUrls: string[] = [];
    let inFlight = 0;
    let peakConcurrency = 0;

    const treeEntries = [
      { path: 'node_modules/pkg/index.js', mode: '100644', type: 'blob', sha: 'sha-nm', size: 100 },
      { path: 'dist/bundle.js', mode: '100644', type: 'blob', sha: 'sha-dist', size: 100 },
      { path: '.env.local.ts', mode: '100644', type: 'blob', sha: 'sha-env', size: 50 },
      { path: 'src/vendor.min.js', mode: '100644', type: 'blob', sha: 'sha-min', size: 50 },
      { path: 'src/symlink.ts', mode: '120000', type: 'blob', sha: 'sha-sym', size: 10 },
      { path: 'submod', mode: '160000', type: 'commit', sha: 'sha-sub' },
      { path: 'README.md', mode: '100644', type: 'blob', sha: 'sha-md', size: 120 },
      { path: 'src/index.ts', mode: '100644', type: 'blob', sha: 'sha-idx', size: 80 },
      { path: 'src/helper.ts', mode: '100644', type: 'blob', sha: 'sha-hlp', size: 60 },
      { path: 'src/huge.ts', mode: '100644', type: 'blob', sha: 'sha-huge', size: 200_000 },
    ];

    const fakeFetch: FetchLike = async (input, init) => {
      assert.equal(init?.redirect, 'manual');
      const url = String(input);
      requestedUrls.push(url);
      inFlight += 1;
      peakConcurrency = Math.max(peakConcurrency, inFlight);

      try {
        await new Promise((resolve) => setTimeout(resolve, 10));

        if (url === 'https://api.github.com/repos/acme/demo') {
          return jsonResponse(
            {
              name: 'demo',
              private: false,
              default_branch: 'main',
              language: 'TypeScript',
              description: 'Demo repo',
              html_url: 'https://github.com/acme/demo',
              owner: { login: 'acme' },
            },
            200,
            { 'x-ratelimit-remaining': '58', 'x-ratelimit-limit': '60' },
          );
        }
        if (url === 'https://api.github.com/repos/acme/demo/branches/main') {
          return jsonResponse({ commit: { sha: 'commit-abc-123' } });
        }
        if (url === 'https://api.github.com/repos/acme/demo/git/trees/commit-abc-123?recursive=1') {
          return jsonResponse({ sha: 'commit-abc-123', truncated: false, tree: treeEntries });
        }
        if (url === 'https://api.github.com/repos/acme/demo/git/blobs/sha-idx') {
          return jsonResponse({
            size: 40,
            encoding: 'base64',
            content: encodeBase64("import { helper } from './helper';\nexport const x = helper();\n"),
          });
        }
        if (url === 'https://api.github.com/repos/acme/demo/git/blobs/sha-hlp') {
          return jsonResponse({
            size: 30,
            encoding: 'base64',
            content: encodeBase64('export const helper = () => 1;\n'),
          });
        }
        return jsonResponse({ message: 'Not Found' }, 404);
      } finally {
        inFlight -= 1;
      }
    };

    const config = loadConfig({});
    const service = createGitHubService({ fetchImpl: fakeFetch });
    const result = await service.fetchRepositoryForAnalysis(
      'https://github.com/acme/demo.git/',
      config.github,
    );

    assert.equal(result.repository.commitSha, 'commit-abc-123');
    assert.equal(result.repository.defaultBranch, 'main');
    assert.equal(result.files.length, 2);
    assert.deepEqual(
      result.files.map((f) => f.path).sort(),
      ['src/helper.ts', 'src/index.ts'],
    );
    assert.ok(peakConcurrency <= config.github.concurrency);
    assert.equal(result.coverage.complete, false);
    assert.equal(result.coverage.skippedByReason.oversizedFile, 1);
    assert.equal(result.coverage.rateLimitRemaining, 58);
    assert.equal(result.warnings.length, 1);
    assert.ok(
      requestedUrls.every((u) => u.startsWith('https://api.github.com/')),
      'All requests must target api.github.com only',
    );
  });

  it('marks partial coverage when maxFiles, maxTotalBytes, or GitHub tree truncation occur', async () => {
    const treeEntries = Array.from({ length: 5 }, (_, i) => ({
      path: `src/mod${i}.ts`,
      mode: '100644',
      type: 'blob',
      sha: `sha-${i}`,
      size: 400,
    }));

    const fakeFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url.endsWith('/repos/acme/big')) {
        return jsonResponse({
          name: 'big',
          private: false,
          default_branch: 'main',
          language: 'TypeScript',
          description: null,
          html_url: 'https://github.com/acme/big',
          owner: { login: 'acme' },
        });
      }
      if (url.endsWith('/branches/main')) {
        return jsonResponse({ commit: { sha: 'sha-big' } });
      }
      if (url.includes('/git/trees/')) {
        return jsonResponse({ sha: 'sha-big', truncated: true, tree: treeEntries });
      }
      return jsonResponse({
        size: 400,
        encoding: 'base64',
        content: encodeBase64('export const v = 1;\n' + ' '.repeat(380)),
      });
    };

    const base = loadConfig({}).github;
    const service = createGitHubService({ fetchImpl: fakeFetch });
    const result = await service.fetchRepositoryForAnalysis('acme/big', {
      ...base,
      maxFiles: 4,
      maxTotalBytes: 900,
      concurrency: 1,
    });

    assert.equal(result.coverage.complete, false);
    assert.equal(result.coverage.treeTruncated, true);
    assert.equal(result.coverage.analyzedFiles, 2);
    assert.equal(result.coverage.skippedByReason.fileCountLimit, 1);
    assert.equal(result.coverage.skippedByReason.totalBytesBudget, 2);
    assert.ok(result.coverage.limitReached.includes('maxFiles=4'));
    assert.ok(result.coverage.limitReached.includes('maxTotalBytes=900'));
    assert.ok(result.coverage.limitReached.includes('githubTreeTruncated'));
    assert.match(result.warnings[0] ?? '', /Partial coverage/i);
  });

  it('rejects private repos, empty repos, unsupported-only repos, rate limits, timeouts, and redirects', async () => {
    const base = loadConfig({ GITHUB_TOKEN: 'secret-token-never-expose' }).github;

    const assertFailure = async (fakeFetch: FetchLike, expectedStatus: number, expectedCode: string) => {
      const service = createGitHubService({ fetchImpl: fakeFetch });
      await assert.rejects(
        () => service.fetchRepositoryForAnalysis('acme/target', base),
        (error) => {
          assert.ok(error instanceof HttpError);
          assert.equal(error.statusCode, expectedStatus);
          assert.equal(error.code, expectedCode);
          assert.doesNotMatch(error.message, /secret-token-never-expose/);
          return true;
        },
      );
    };

    // Private repo
    await assertFailure(
      async () =>
        jsonResponse({
          name: 'target',
          private: true,
          default_branch: 'main',
          language: null,
          description: null,
          html_url: 'https://github.com/acme/target',
          owner: { login: 'acme' },
        }),
      403,
      'PRIVATE_REPOSITORY',
    );

    // Empty repo (409 on branch/tree)
    await assertFailure(async (input) => {
      const url = String(input);
      if (url.endsWith('/repos/acme/target')) {
        return jsonResponse({
          name: 'target',
          private: false,
          default_branch: 'main',
          language: null,
          description: null,
          html_url: 'https://github.com/acme/target',
          owner: { login: 'acme' },
        });
      }
      return jsonResponse({ message: 'Git Repository is empty.' }, 409);
    }, 400, 'EMPTY_REPOSITORY');

    // No supported JS/TS files
    await assertFailure(async (input) => {
      const url = String(input);
      if (url.endsWith('/repos/acme/target')) {
        return jsonResponse({
          name: 'target',
          private: false,
          default_branch: 'main',
          language: 'Python',
          description: null,
          html_url: 'https://github.com/acme/target',
          owner: { login: 'acme' },
        });
      }
      if (url.endsWith('/branches/main')) {
        return jsonResponse({ commit: { sha: 'sha-empty-ts' } });
      }
      return jsonResponse({
        sha: 'sha-empty-ts',
        truncated: false,
        tree: [{ path: 'main.py', mode: '100644', type: 'blob', sha: 's1', size: 20 }],
      });
    }, 400, 'NO_SUPPORTED_FILES');

    // Rate limit 429
    await assertFailure(
      async () =>
        jsonResponse(
          { message: 'API rate limit exceeded' },
          403,
          { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1797970000' },
        ),
      429,
      'GITHUB_RATE_LIMIT',
    );

    // Redirect blocked
    await assertFailure(
      async () => new Response(null, { status: 302, headers: { Location: 'https://evil.example/' } }),
      502,
      'UPSTREAM_REDIRECT_BLOCKED',
    );

    // Upstream 500
    await assertFailure(
      async () => jsonResponse({ message: 'Server Error' }, 500),
      502,
      'UPSTREAM_GITHUB_ERROR',
    );

    // Timeout
    const timeoutService = createGitHubService({
      fetchImpl: (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        }),
    });
    await assert.rejects(
      () => timeoutService.fetchRepositoryForAnalysis('acme/target', { ...base, timeoutMs: 20 }),
      (error) => error instanceof HttpError && error.statusCode === 504 && error.code === 'GITHUB_TIMEOUT',
    );
  });

  it('prioritizes application source files over tests, configs, and declarations', () => {
    const filtered = selectRepositoryFiles(
      [
        { path: 'src/types.d.ts', mode: '100644', type: 'blob', sha: '1', size: 10 },
        { path: 'tests/app.test.ts', mode: '100644', type: 'blob', sha: '2', size: 10 },
        { path: 'vite.config.ts', mode: '100644', type: 'blob', sha: '3', size: 10 },
        { path: 'src/app.ts', mode: '100644', type: 'blob', sha: '4', size: 10 },
      ],
      2,
      1024,
    );

    assert.deepEqual(
      filtered.selected.map((item) => item.path),
      ['src/app.ts', 'vite.config.ts'],
    );
    assert.equal(filtered.skippedByReason.fileCountLimit, 2);
  });

  it('enforces maxTotalBytes across concurrent blob downloads without overshooting budget', async () => {
    const entries = Array.from({ length: 6 }, (_, i) => ({
      path: `src/file${i}.ts`,
      mode: '100644',
      type: 'blob',
      sha: `blob-${i}`,
      size: 500,
    }));

    const fakeFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url.endsWith('/repos/acme/budget')) {
        return jsonResponse({
          name: 'budget',
          private: false,
          default_branch: 'main',
          language: 'TypeScript',
          description: null,
          html_url: 'https://github.com/acme/budget',
          owner: { login: 'acme' },
        });
      }
      if (url.endsWith('/branches/main')) {
        return jsonResponse({ commit: { sha: 'sha-budget' } });
      }
      if (url.includes('/git/trees/')) {
        return jsonResponse({ sha: 'sha-budget', truncated: false, tree: entries });
      }
      return jsonResponse({
        size: 500,
        encoding: 'base64',
        content: encodeBase64('x'.repeat(500)),
      });
    };

    const base = loadConfig({}).github;
    const service = createGitHubService({ fetchImpl: fakeFetch });
    const result = await service.fetchRepositoryForAnalysis('acme/budget', {
      ...base,
      maxFiles: 10,
      maxTotalBytes: 1100,
      concurrency: 3,
    });

    const actualBytes = result.files.reduce(
      (sum, f) => sum + Buffer.byteLength(f.content, 'utf8'),
      0,
    );
    assert.ok(actualBytes <= 1100, `Expected <= 1100 downloaded bytes, got ${actualBytes}`);
    assert.equal(result.files.length, 2);
    assert.equal(result.coverage.complete, false);
    assert.ok(result.coverage.limitReached.includes('maxTotalBytes=1100'));
  });
});
