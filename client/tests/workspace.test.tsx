import './setupDom.js';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { analyzeProject, computeReverseImpact, createDemoFixture } from '../../analysis/index.js';
import type {
  AnalysisResult,
  ReportDetail,
  ReportListResponseData,
  ReportSummary,
} from '../../shared/types.js';
import { App } from '../src/App.js';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeSampleDetail(saved: boolean): ReportDetail {
  const analysis = analyzeProject(createDemoFixture());
  return {
    id: saved ? '6769a2f00000000000000001' : 'sample-transient',
    source: 'sample',
    saved,
    repository: {
      owner: 'repolens',
      name: 'sample-checkout',
      fullName: 'repolens/sample-checkout',
      url: 'https://github.com/repolens/sample-checkout',
      defaultBranch: 'main',
      commitSha: 'sample-fixture-v1',
      primaryLanguage: 'TypeScript',
      isPrivate: false,
      description: 'Built-in 7-module checkout sample.',
    },
    analysis,
    coverage: {
      complete: true,
      totalTreeEntries: 7,
      supportedSourceFiles: 7,
      analyzedFiles: 7,
      skippedFiles: 0,
      skippedByReason: {
        excludedPath: 0,
        unsupportedExtension: 0,
        oversizedFile: 0,
        totalBytesBudget: 0,
        fileCountLimit: 0,
        nonBlobOrSymlink: 0,
      },
      treeTruncated: false,
      limitReached: [],
    },
    engineVersion: '2.0.0',
    analyzedAt: '2026-12-24T12:00:00.000Z',
    analysisDurationMs: 12,
    expiresAt: saved ? '2026-12-31T12:00:00.000Z' : null,
  };
}

function makePartialGitHubDetail(): ReportDetail {
  const analysis: AnalysisResult = analyzeProject([
    { path: 'src/index.ts', content: "import { pay } from './pay';\nexport const run = pay;\n" },
    { path: 'src/pay.ts', content: "import { missing } from './omitted';\nexport const pay = () => missing;\n" },
  ]);

  return {
    id: '6769a2f00000000000000099',
    source: 'github',
    saved: true,
    repository: {
      owner: 'Areeb8792',
      name: 'Alg-eCom',
      fullName: 'Areeb8792/Alg-eCom',
      url: 'https://github.com/Areeb8792/Alg-eCom',
      defaultBranch: 'main',
      commitSha: 'fc5645dab0ae1ca25f4fa8ead0891be555f4d5fc',
      primaryLanguage: 'TypeScript',
      isPrivate: false,
      description: null,
    },
    analysis,
    coverage: {
      complete: false,
      totalTreeEntries: 376,
      supportedSourceFiles: 78,
      analyzedFiles: 30,
      skippedFiles: 48,
      skippedByReason: {
        excludedPath: 12,
        unsupportedExtension: 286,
        oversizedFile: 0,
        totalBytesBudget: 0,
        fileCountLimit: 48,
        nonBlobOrSymlink: 0,
      },
      treeTruncated: false,
      limitReached: ['maxFiles=30'],
      partialReason:
        'Partial coverage (30 of 78 supported files analyzed): 48 file(s) skipped due to maxFiles=30. Unresolved relative imports may reference omitted files.',
    },
    engineVersion: '2.0.0',
    analyzedAt: '2026-12-24T12:05:00.000Z',
    analysisDurationMs: 420,
    expiresAt: '2026-12-31T12:05:00.000Z',
  };
}

const originalFetch = globalThis.fetch;

afterEach(() => {
  cleanup();
  globalThis.fetch = originalFetch;
});

describe('RepoLens Workspace UI flows', () => {
  it('loads the 7-file demo, displays impact and cycles, and supports file switching', async () => {
    const sample = makeSampleDetail(true);

    globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === '/api/auth/me') return jsonResponse(200, { enabled: false, login: null });

      if (url === '/api/health') {
        return jsonResponse(200, {
          ok: true,
          service: 'repolens',
          status: 'alive',
          timestamp: '2026-12-24T12:00:00.000Z',
          uptimeSeconds: 10,
        });
      }
      if (url === '/api/ready') {
        return jsonResponse(200, {
          ok: true,
          service: 'repolens',
          status: 'ready',
          timestamp: '2026-12-24T12:00:00.000Z',
          database: {
            state: 'connected',
            readyState: 1,
            configured: true,
            message: 'MongoDB connected.',
          },
          note: 'Ready.',
        });
      }
      if (url.startsWith('/api/reports?')) {
        const list: ReportListResponseData = { items: [], page: 1, limit: 12, total: 0, totalPages: 0 };
        return jsonResponse(200, { success: true, data: list, warnings: [] });
      }
      if (url === '/api/reports' && init?.method === 'POST') {
        return jsonResponse(201, { success: true, data: sample, warnings: [] });
      }
      if (url.includes('/impact?')) {
        const parsed = new URL(url, 'http://localhost');
        const file = parsed.searchParams.get('file') ?? 'pricing.ts';
        const impact = computeReverseImpact(sample.analysis, file);
        return jsonResponse(200, {
          success: true,
          data: { reportId: sample.id, source: 'sample', saved: true, impact },
          warnings: [],
        });
      }
      return jsonResponse(404, { ok: false, success: false, error: { code: 'NOT_FOUND', message: 'Not found' } });
    };

    render(<App />);

    // 1. Trigger initial demo load.
    const demoBtn = await screen.findByRole('button', { name: /Open 7-File Sample Demo/i });
    fireEvent.click(demoBtn);

    // File explorer renders all 7 sample files and defaults to Impact Atlas on pricing.ts.
    const explorer = await screen.findByLabelText('File explorer');
    await waitFor(() => {
      assert.ok(within(explorer).getByText('pricing.ts'));
      assert.ok(within(explorer).getByText('help.ts'));
    });

    // Confirm Impact view shows 3 direct, 2 indirect, 5 total affected, accessible list, and telemetry status bar.
    fireEvent.click(screen.getByRole('button', { name: /^Impact$/i }));
    const main = screen.getByRole('main');
    await waitFor(() => {
      assert.ok(within(main).getByText('3 direct'));
      assert.ok(within(main).getByText('2 indirect'));
      assert.ok(within(main).getByText('5 total affected'));
      assert.ok(screen.getByLabelText('Workspace telemetry bar'));
    });

    // Expand Paths & Evidence drawer and confirm indirect shortest-path targets appear.
    fireEvent.click(within(main).getByRole('button', { name: /Show Paths & Evidence/i }));
    await waitFor(() => {
      assert.ok(within(main).getByRole('button', { name: 'App.tsx' }));
      assert.ok(within(main).getByRole('button', { name: 'analytics.ts' }));
    });

    // Switch layout mode from Impact Atlas to Topology and switch to Accessible List table, preserving pricing.ts selection.
    fireEvent.click(within(main).getByRole('button', { name: /^Topology$/i }));
    assert.ok(within(main).getByText(/Dependency topology/i));
    fireEvent.click(within(main).getByRole('button', { name: /Accessible List/i }));
    assert.ok(within(main).getByLabelText('Accessible dependency edge list'));

    // Selecting help.ts from explorer updates impact to 0 affected.
    fireEvent.click(within(explorer).getByRole('button', { name: /help\.ts/i }));
    fireEvent.click(screen.getByRole('button', { name: /^Impact$/i }));
    await waitFor(() => {
      assert.ok(within(main).getByText('0 total affected'));
    });

    // Switch to Cycles tab and inspect pricing.ts <-> tax.ts witness.
    const workspaceNav = screen.getByLabelText('Workspace views');
    fireEvent.click(within(workspaceNav).getByRole('button', { name: /^Cycles/i }));
    await waitFor(() => {
      assert.ok(within(main).getByText('Cycle #1'));
      assert.ok(within(main).getAllByText(/pricing\.ts/).length >= 1);
    });
    fireEvent.click(within(main).getByRole('button', { name: /Highlight in Graph/i }));
    await waitFor(() => {
      assert.ok(within(main).getByText(/Filtered to selected cycle witness/i));
    });
  });

  it('validates bad GitHub URLs, renders partial GitHub coverage warnings, and reopens saved reports', async () => {
    const partial = makePartialGitHubDetail();
    const summary: ReportSummary = {
      id: partial.id,
      source: 'github',
      repositoryName: partial.repository.name,
      repositoryFullName: partial.repository.fullName,
      commitSha: partial.repository.commitSha,
      analyzedAt: partial.analyzedAt,
      fileCount: partial.analysis.stats.fileCount,
      edgeCount: partial.analysis.stats.edgeCount,
      cycleCount: partial.analysis.stats.cycleCount,
      coverageComplete: false,
      analyzedFiles: partial.coverage.analyzedFiles,
      supportedSourceFiles: partial.coverage.supportedSourceFiles,
      analysisDurationMs: partial.analysisDurationMs,
    };

    let reportsList: ReportSummary[] = [summary];

    globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === '/api/auth/me') return jsonResponse(200, { enabled: false, login: null });

      if (url === '/api/health') {
        return jsonResponse(200, {
          ok: true,
          service: 'repolens',
          status: 'alive',
          timestamp: '2026-12-24T12:00:00.000Z',
          uptimeSeconds: 10,
        });
      }
      if (url === '/api/ready') {
        return jsonResponse(200, {
          ok: true,
          service: 'repolens',
          status: 'ready',
          timestamp: '2026-12-24T12:00:00.000Z',
          database: { state: 'connected', readyState: 1, configured: true, message: 'Connected' },
          note: 'Ready.',
        });
      }
      if (url.startsWith('/api/reports?')) {
        return jsonResponse(200, {
          success: true,
          data: { items: reportsList, page: 1, limit: 12, total: reportsList.length, totalPages: 1 },
          warnings: [],
        });
      }
      if (url === '/api/reports' && init?.method === 'POST') {
        return jsonResponse(201, {
          success: true,
          data: partial,
          warnings: [partial.coverage.partialReason!],
        });
      }
      if (url === `/api/reports/${partial.id}` && (!init?.method || init.method === 'GET')) {
        return jsonResponse(200, {
          success: true,
          data: partial,
          warnings: [partial.coverage.partialReason!],
        });
      }
      if (url.includes('/impact?')) {
        const parsed = new URL(url, 'http://localhost');
        const file = parsed.searchParams.get('file') ?? 'src/pay.ts';
        const impact = computeReverseImpact(partial.analysis, file);
        return jsonResponse(200, {
          success: true,
          data: { reportId: partial.id, source: 'github', saved: true, impact },
          warnings: [],
        });
      }
      return jsonResponse(404, { ok: false, success: false, error: { code: 'NOT_FOUND', message: 'Not found' } });
    };

    render(<App />);

    // Invalid repository URL shows actionable validation error before hitting backend.
    const repoInput = await screen.findByLabelText('GitHub repository URL');
    fireEvent.change(repoInput, { target: { value: 'https://gitlab.com/not/github' } });
    fireEvent.click(screen.getByRole('button', { name: /^Analyze$/i }));
    await waitFor(() => {
      assert.ok(screen.getByRole('alert'));
      assert.ok(screen.getByText(/Only public https:\/\/github\.com/i));
    });

    // Valid GitHub repository URL loads partial coverage warning (30 of 78 files).
    fireEvent.change(repoInput, { target: { value: 'https://github.com/Areeb8792/Alg-eCom' } });
    fireEvent.click(screen.getByRole('button', { name: /^Analyze$/i }));

    await waitFor(() => {
      assert.ok(screen.getAllByText(/Partial coverage \(30 of 78 supported files analyzed\)/i).length >= 1);
    });

    // History tab allows reopening the saved report cleanly.
    fireEvent.click(screen.getByRole('button', { name: /^History/i }));
    const openBtn = await screen.findByRole('button', { name: /^Open$/i });
    fireEvent.click(openBtn);
    await waitFor(() => {
      assert.ok(screen.getByLabelText('Interactive dependency graph'));
    });
  });

  it('handles offline MongoDB unsaved sample fallback and prevents stale impact request races', async () => {
    const unsavedSample = makeSampleDetail(false);
    const deferredPricing = createDeferred<Response>();
    const deferredCart = createDeferred<Response>();

    globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === '/api/auth/me') return jsonResponse(200, { enabled: false, login: null });

      if (url === '/api/health') {
        return jsonResponse(200, {
          ok: true,
          service: 'repolens',
          status: 'alive',
          timestamp: '2026-12-24T12:00:00.000Z',
          uptimeSeconds: 10,
        });
      }
      if (url === '/api/ready') {
        return jsonResponse(503, {
          ok: false,
          service: 'repolens',
          status: 'unavailable',
          timestamp: '2026-12-24T12:00:00.000Z',
          database: {
            state: 'disconnected',
            readyState: 0,
            configured: true,
            message: 'Database offline.',
          },
          note: 'Offline.',
        });
      }
      if (url.startsWith('/api/reports?')) {
        return jsonResponse(503, {
          ok: false,
          success: false,
          error: { code: 'DATABASE_UNAVAILABLE', message: 'MongoDB is disconnected.' },
        });
      }
      if (url === '/api/reports' && init?.method === 'POST') {
        return jsonResponse(200, {
          success: true,
          data: unsavedSample,
          warnings: ['MongoDB unavailable; sample report returned without persistence.'],
        });
      }
      if (url.includes('/impact?')) {
        const parsed = new URL(url, 'http://localhost');
        const file = parsed.searchParams.get('file');
        if (file === 'pricing.ts') return deferredPricing.promise;
        if (file === 'Cart.tsx') return deferredCart.promise;
        const impact = computeReverseImpact(unsavedSample.analysis, file ?? 'pricing.ts');
        return jsonResponse(200, {
          success: true,
          data: { reportId: unsavedSample.id, source: 'sample', saved: false, impact },
          warnings: [],
        });
      }
      return jsonResponse(404, { ok: false, success: false, error: { code: 'NOT_FOUND', message: 'Not found' } });
    };

    render(<App />);

    // Load unsaved sample while DB is disconnected.
    fireEvent.click(await screen.findByRole('button', { name: /Open 7-File Sample Demo/i }));
    await waitFor(() => {
      assert.ok(screen.getByText(/Unsaved transient report/i));
    });

    // Switch quickly to Cart.tsx while pricing.ts impact is still pending,
    // then resolve pricing.ts LATE (stale response!) after Cart.tsx resolves.
    const explorer = screen.getByLabelText('File explorer');
    fireEvent.click(within(explorer).getByRole('button', { name: /Cart\.tsx/i }));

    deferredCart.resolve(
      jsonResponse(200, {
        success: true,
        data: {
          reportId: unsavedSample.id,
          source: 'sample',
          saved: false,
          impact: computeReverseImpact(unsavedSample.analysis, 'Cart.tsx'),
        },
        warnings: [],
      }),
    );

    // Resolving stale pricing.ts promise afterwards must NOT overwrite Cart.tsx's impact!
    deferredPricing.resolve(
      jsonResponse(200, {
        success: true,
        data: {
          reportId: unsavedSample.id,
          source: 'sample',
          saved: false,
          impact: computeReverseImpact(unsavedSample.analysis, 'pricing.ts'),
        },
        warnings: [],
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: /^Impact$/i }));
    const main = screen.getByRole('main');
    await waitFor(() => {
      assert.ok(within(main).getByText('1 direct'));
      assert.ok(within(main).getByText('1 total affected'));
    });
  });

  it('cancels an in-flight GitHub analysis without discarding the currently loaded demo and supports report deletion', async () => {
    const sample = makeSampleDetail(true);
    let savedList: ReportSummary[] = [
      {
        id: sample.id,
        source: 'sample',
        repositoryName: sample.repository.name,
        repositoryFullName: sample.repository.fullName,
        commitSha: sample.repository.commitSha,
        analyzedAt: sample.analyzedAt,
        fileCount: sample.analysis.stats.fileCount,
        edgeCount: sample.analysis.stats.edgeCount,
        cycleCount: sample.analysis.stats.cycleCount,
        coverageComplete: true,
        analyzedFiles: 7,
        supportedSourceFiles: 7,
        analysisDurationMs: 12,
      },
    ];
    let deletedIds: string[] = [];

    globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === '/api/auth/me') return jsonResponse(200, { enabled: false, login: null });

      if (url === '/api/health') {
        return jsonResponse(200, {
          ok: true,
          service: 'repolens',
          status: 'alive',
          timestamp: '2026-12-24T12:00:00.000Z',
          uptimeSeconds: 10,
        });
      }
      if (url === '/api/ready') {
        return jsonResponse(200, {
          ok: true,
          service: 'repolens',
          status: 'ready',
          timestamp: '2026-12-24T12:00:00.000Z',
          database: { state: 'connected', readyState: 1, configured: true, message: 'Connected' },
          note: 'Ready.',
        });
      }
      if (url.startsWith('/api/reports?')) {
        return jsonResponse(200, {
          success: true,
          data: { items: savedList, page: 1, limit: 12, total: savedList.length, totalPages: 1 },
          warnings: [],
        });
      }
      if (url === '/api/reports' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { source: string };
        if (body.source === 'sample') {
          return jsonResponse(201, { success: true, data: sample, warnings: [] });
        }
        // Hang until aborted via Cancel button.
        return new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            reject(new DOMException('The request was aborted.', 'AbortError'));
          });
        });
      }
      if (url === `/api/reports/${sample.id}` && init?.method === 'DELETE') {
        deletedIds.push(sample.id);
        savedList = [];
        return new Response(null, { status: 204 });
      }
      if (url.includes('/impact?')) {
        const impact = computeReverseImpact(sample.analysis, 'pricing.ts');
        return jsonResponse(200, {
          success: true,
          data: { reportId: sample.id, source: 'sample', saved: true, impact },
          warnings: [],
        });
      }
      return jsonResponse(404, { ok: false, success: false, error: { code: 'NOT_FOUND', message: 'Not found' } });
    };

    render(<App />);

    // Load 7-file demo first.
    fireEvent.click(await screen.findByRole('button', { name: /Open 7-File Sample Demo/i }));
    const explorer = await screen.findByLabelText('File explorer');
    await waitFor(() => {
      assert.ok(within(explorer).getByText('pricing.ts'));
    });

    // Search filter hides pricing.ts -> shows clear notice keeping selection context; clearing restores it.
    const searchInput = within(explorer).getByLabelText('Filter files by path');
    fireEvent.change(searchInput, { target: { value: 'Cart' } });
    await waitFor(() => {
      assert.ok(within(explorer).getByText(/Selected file hidden by filter/i));
    });
    fireEvent.click(within(explorer).getByRole('button', { name: /Clear file filter/i }));
    await waitFor(() => {
      assert.ok(within(explorer).getByText('pricing.ts'));
    });

    // Start GitHub analysis and cancel it mid-flight: demo remains intact.
    fireEvent.change(screen.getByLabelText('GitHub repository URL'), {
      target: { value: 'acme/slow-repo' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Analyze$/i }));
    const cancelButtons = await screen.findAllByRole('button', { name: /^Cancel$/i });
    fireEvent.click(cancelButtons[0]);

    await waitFor(() => {
      assert.equal(screen.queryByRole('button', { name: /^Cancel$/i }), null);
      assert.ok(within(explorer).getByText('pricing.ts'));
    });

    // Open History and delete the active report (clearing active transient state cleanly).
    fireEvent.click(screen.getByRole('button', { name: /^History/i }));
    const delBtn = await screen.findByRole('button', { name: /Delete report repolens\/sample-checkout/i });
    fireEvent.click(delBtn);
    await waitFor(() => {
      assert.deepEqual(deletedIds, [sample.id]);
      assert.ok(screen.getByText(/No saved reports exist in this session yet/i));
      assert.equal(screen.queryByText(/Unsaved transient report/i), null);
    });
  });
});

describe('optional GitHub account control', () => {
  it('supports guest sign-in CTA, URL callback scrubbing, account popover metadata, logout isolation, and error banners', async () => {
    const { AccountControl } = await import('../src/components/layout/AccountControl.js');
    const authPayload = (overrides: Record<string, unknown> = {}) => ({
      enabled: true,
      authenticated: false,
      status: 'guest',
      login: null,
      user: null,
      savedReportCount: null,
      sessionExpiresAt: null,
      retention: { guestReportTtlDays: 7, accountReportTtlDays: 30, maxReportsPerSession: 20 },
      ...overrides,
    });

    // 1. Standalone AccountControl renders Sign in link for guests.
    const guestControl = render(
      <AccountControl
        authSession={authPayload() as never}
        isCheckingAuth={false}
        isRedirectingToGitHub={false}
        isLoggingOut={false}
        savedReportsTotal={null}
        onStartGitHubSignIn={() => undefined}
        onSignOut={() => undefined}
        onRetryAuth={() => undefined}
        onOpenReports={() => undefined}
      />,
    );
    assert.equal(
      (await screen.findByRole('link', { name: 'Sign in with GitHub' })).getAttribute('href'),
      '/api/auth/github',
    );
    guestControl.unmount();

    // 2. Full App handles ?auth=success callback, scrubs URL query, opens saved account report, and restores guest history cleanly on logout.
    window.history.replaceState(null, '', '/?auth=success');
    const accountDetail: ReportDetail = {
      ...makeSampleDetail(true),
      id: '6769a2f00000000000000777',
      repository: {
        ...makeSampleDetail(true).repository,
        owner: 'acme',
        name: 'account-repo',
        fullName: 'acme/account-repo',
        url: 'https://github.com/acme/account-repo',
      },
    };
    const accountSummary: ReportSummary = {
      id: accountDetail.id,
      source: 'sample',
      repositoryName: 'account-repo',
      repositoryFullName: 'acme/account-repo',
      commitSha: 'acctsha1',
      analyzedAt: '2026-12-24T12:00:00.000Z',
      fileCount: 7,
      edgeCount: 7,
      cycleCount: 1,
      coverageComplete: true,
      analyzedFiles: 7,
      supportedSourceFiles: 7,
      analysisDurationMs: 12,
    };
    const guestSummary: ReportSummary = {
      id: '6769a2f00000000000000111',
      source: 'sample',
      repositoryName: 'sample-checkout',
      repositoryFullName: 'repolens/sample-checkout',
      commitSha: 'guestsha1',
      analyzedAt: '2026-12-24T11:50:00.000Z',
      fileCount: 7,
      edgeCount: 7,
      cycleCount: 1,
      coverageComplete: true,
      analyzedFiles: 7,
      supportedSourceFiles: 7,
      analysisDurationMs: 10,
    };

    let currentAuth = authPayload({
      authenticated: true,
      status: 'authenticated',
      login: 'tester',
      user: {
        githubId: 42,
        login: 'tester',
        name: 'Test Engineer',
        avatarUrl: 'https://avatars.githubusercontent.com/u/42?v=4',
        profileUrl: 'https://github.com/tester',
      },
      savedReportCount: 1,
      sessionExpiresAt: '2026-12-31T12:00:00.000Z',
    });
    let logoutStatus = 503;

    globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === '/api/auth/me') return jsonResponse(200, currentAuth);
      if (url === '/api/auth/logout' && init?.method === 'POST') {
        if (logoutStatus === 204) {
          currentAuth = authPayload();
          return new Response(null, { status: 204 });
        }
        return jsonResponse(logoutStatus, {});
      }
      if (url === '/api/health') {
        return jsonResponse(200, {
          ok: true,
          service: 'repolens',
          status: 'alive',
          timestamp: '2026-12-24T12:00:00.000Z',
          uptimeSeconds: 10,
        });
      }
      if (url === '/api/ready') {
        return jsonResponse(200, {
          ok: true,
          service: 'repolens',
          status: 'ready',
          timestamp: '2026-12-24T12:00:00.000Z',
          database: { state: 'connected', readyState: 1, configured: true, message: 'Connected' },
          note: 'Ready.',
        });
      }
      if (url.startsWith('/api/reports?')) {
        const items = currentAuth.authenticated ? [accountSummary] : [guestSummary];
        return jsonResponse(200, {
          success: true,
          data: { items, page: 1, limit: 12, total: items.length, totalPages: 1 },
          warnings: [],
        });
      }
      if (url === `/api/reports/${accountDetail.id}`) {
        return jsonResponse(200, { success: true, data: accountDetail, warnings: [] });
      }
      if (url.includes('/impact?')) {
        return jsonResponse(200, {
          success: true,
          data: {
            reportId: accountDetail.id,
            source: 'sample',
            saved: true,
            impact: computeReverseImpact(accountDetail.analysis, 'pricing.ts'),
          },
          warnings: [],
        });
      }
      return jsonResponse(404, { ok: false, success: false, error: { code: 'NOT_FOUND', message: 'Not found' } });
    };

    render(<App />);

    // Query param is scrubbed and connected banner renders WITHOUT triggering any URL validation error banner.
    await waitFor(() => {
      assert.equal(window.location.search, '');
      assert.ok(screen.getByText(/GitHub account connected/i));
      assert.equal(screen.queryByRole('alert'), null);
      assert.equal(
        screen.getByLabelText('GitHub repository URL').getAttribute('aria-invalid'),
        'false',
      );
      assert.ok(screen.getByText('acme/account-repo'));
    });

    // Open saved account report cleanly while signed in.
    fireEvent.click(screen.getByRole('button', { name: /acme\/account-repo/i }));
    await waitFor(() => {
      assert.ok(screen.getByText(/acme\/account-repo/i));
      assert.ok(screen.getByLabelText('File explorer').textContent?.includes('pricing.ts'));
    });

    // Account trigger opens Paper Atlas menu displaying verified metadata.
    const accountBtn = await screen.findByRole('button', { name: /@tester/i });
    fireEvent.click(accountBtn);
    const menu = await screen.findByRole('menu', { name: /GitHub account details/i });
    assert.ok(within(menu).getByText('Test Engineer'));
    assert.ok(within(menu).getByText(/#42/));
    assert.ok(within(menu).getByText(/30d account · 7d guest/));

    // Sign-out failure reports honest error banner without claiming success.
    fireEvent.click(within(menu).getByRole('menuitem', { name: /Sign out/i }));
    await waitFor(() => {
      assert.match(screen.getByRole('alert').textContent ?? '', /Sign-out failed/);
    });

    // Successful sign-out clears active account report & details cleanly and restores isolated guest history.
    logoutStatus = 204;
    fireEvent.click(screen.getByRole('button', { name: /@tester/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Sign out/i }));
    await waitFor(() => {
      assert.equal((screen.getByRole('link', { name: 'Sign in with GitHub' })).getAttribute('href'), '/api/auth/github');
      assert.ok(screen.getByText(/Switched back to guest mode/i));
      assert.equal(screen.queryByText(/acme\/account-repo/i), null);
      assert.ok(screen.getByText('repolens/sample-checkout'));
    });
  });

  it('handles ?auth=cancelled redirect cleanly without blocking guest demo mode', async () => {
    window.history.replaceState(null, '', '/?auth=cancelled');
    globalThis.fetch = async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === '/api/auth/me') {
        return jsonResponse(200, {
          enabled: true,
          authenticated: false,
          status: 'guest',
          login: null,
          user: null,
          savedReportCount: null,
          sessionExpiresAt: null,
          retention: { guestReportTtlDays: 7, accountReportTtlDays: 30, maxReportsPerSession: 20 },
        });
      }
      if (url === '/api/health') {
        return jsonResponse(200, { ok: true, service: 'repolens', status: 'alive', timestamp: '2026-12-24T12:00:00.000Z', uptimeSeconds: 10 });
      }
      if (url === '/api/ready') {
        return jsonResponse(200, {
          ok: true,
          service: 'repolens',
          status: 'ready',
          timestamp: '2026-12-24T12:00:00.000Z',
          database: { state: 'connected', readyState: 1, configured: true, message: 'Connected' },
          note: 'Ready.',
        });
      }
      if (url.startsWith('/api/reports?')) {
        return jsonResponse(200, {
          success: true,
          data: { items: [], page: 1, limit: 12, total: 0, totalPages: 0 },
          warnings: [],
        });
      }
      return jsonResponse(404, { ok: false, success: false, error: { code: 'NOT_FOUND', message: 'Not found' } });
    };

    render(<App />);

    await waitFor(() => {
      assert.equal(window.location.search, '');
      assert.ok(screen.getByText(/GitHub sign-in cancelled/i));
      assert.ok(screen.getByRole('button', { name: /Open 7-File Sample Demo/i }));
    });
  });
});
