# RepoLens Architecture

RepoLens is a TypeScript MERN stack application structured with strict separation between shared contracts, static analysis, Express API/persistence, and React UI.

## Module Boundaries

```text
shared/types.ts          Shared serializable TypeScript contracts (API + analysis + impact + reports)
        ▲
        ├──── analysis/  Pure in-memory TS AST static dependency & impact engine (no Express/DB/GitHub/React)
        ├──── server/    Express API, GitHub REST client, Zod validators, session/CSRF/rate-limit, Mongoose store
        └──── client/    React + Vite interactive workspace, React Flow + Dagre graph, and UI tests
```

## Implemented Frontend Structure (`client/src/`)

- [client/src/api/auth.ts](../client/src/api/auth.ts), [client/src/api/reports.ts](../client/src/api/reports.ts) & [client/src/api/status.ts](../client/src/api/status.ts): Centralized REST wrappers using `credentials: 'same-origin'`, `cache: 'no-store'` session probes, structured `ApiClientError` handling, and `AbortSignal` support.
- [client/src/hooks/useRepoLensWorkspace.ts](../client/src/hooks/useRepoLensWorkspace.ts): Coordinates active report state, GitHub/guest identity state, cross-tab sync (`BroadcastChannel` + `localStorage`), `401 SESSION_EXPIRED` / `503 ACCOUNT_UNAVAILABLE` recovery, selected file synchronization, request-sequence + `AbortController` guards against stale races, saved history, and offline sample fallback.
- [client/src/utils/graphTransform.ts](../client/src/utils/graphTransform.ts): Shared preparation layer powering both deterministic Dagre (`LR`) topology (`buildDependencyGraph`) and radial reverse-BFS Impact Atlas rings (`buildImpactAtlasGraph` with dynamic radii, barycenter angular ordering, zero-overlap circular spacing, and an isolated/unaffected bay), plus subset filtering (`all`, `neighborhood`, `impact`, `cycles`), density-aware edge label hiding, and combined cycle + direct-importer indicators.
- [client/src/utils/fileTree.ts](../client/src/utils/fileTree.ts), [client/src/utils/repoValidation.ts](../client/src/utils/repoValidation.ts), [client/src/utils/formatting.ts](../client/src/utils/formatting.ts): Hierarchical full-path tree builder, lightweight client GitHub URL check, and formatting helpers.
- [client/src/components/](../client/src/components):
  - `layout/`: Prussian-blue `TopBar`, underlined `SubNav`, continuous hairline `SelectedFileInspector`, and bottom `StatusBar`
  - `explorer/`: `MODULES` directory `FileExplorer` with Prussian-blue left-edge indicator, search, expand/collapse, parse-error and cycle markers
  - `graph/`: `DependencyGraphView` (`@xyflow/react` zoom/pan/deterministic `getViewportForBounds` resize fitting, rectangular `RepoFileNode` cards, concentric `<ViewportPortal>` ring backdrop, card-border clipped `AtlasEdge`, topology `BackArcEdge`, hover/click edge callout, and accessible table toggle)
  - `impact/`: `ImpactView` uniting the interactive radial `Impact Atlas` stage with a collapsible direct/indirect shortest-path & line/column evidence drawer
  - `diagnostics/`: `CyclesView` (copper-orange cycle ledger) and `DiagnosticsView` (inspection table with category filters + documented analysis scope)
  - `repository/` & `reports/`: `FirstRunHero`, `OverviewView` (architectural specification sheet), and `ReportsHistoryView` (session persistence ledger with open, delete, reanalyze, pagination)

## Implemented Backend Structure (`server/src/`)

- [server/src/config.ts](../server/src/config.ts): Typed environment configuration with bounded defaults (`HOST`, `PORT`, `MONGODB_URI`, optional `GITHUB_TOKEN`, optional OAuth credentials + `APP_ORIGIN`, GitHub limits, guest/account retention TTLs, max reports per session, trust-proxy flag, rate limits).
- [server/src/app.ts](../server/src/app.ts): Pure `createApp()` Express factory with optional `trust proxy`, Helmet CSP (`img-src 'self' data: https://avatars.githubusercontent.com`), `express.json({ limit: '1mb' })`, health routes, `/api/auth/*`, `/api/reports`, JSON 404, and centralized error middleware.
- [server/src/auth.ts](../server/src/auth.ts) & [server/src/models/User.ts](../server/src/models/User.ts): Authorization Code + PKCE (`S256`) GitHub OAuth handler with browser-bound single-use grants, `User` upsert keyed by immutable `githubId` (discarding OAuth access tokens immediately), `OAuthSession` TTL persistence, and multi-device logout revocation.
- [server/src/index.ts](../server/src/index.ts): Server startup, MongoDB connection lifecycle, and graceful `SIGINT`/`SIGTERM` shutdown.
- [server/src/db.ts](../server/src/db.ts): Mongoose connection helper and honest `readyState` mapping.
- [server/src/validators/reportSchemas.ts](../server/src/validators/reportSchemas.ts): Strict Zod schemas and `parseGitHubRepoInput()` normalizer/validator.
- [server/src/utils/repoFilter.ts](../server/src/utils/repoFilter.ts): Deterministic source filtering (`.js/.jsx/.ts/.tsx`), excluded directories/files, symlink/submodule filtering, and priority scoring.
- [server/src/services/githubService.ts](../server/src/services/githubService.ts): Fixed `https://api.github.com` client (`redirect: 'manual'`), commit-pinned tree & blob retrieval, bounded concurrency (`3`), `25s` timeout, `128 KiB`/file, `1 MiB` total budget with atomic byte reservation, partial-coverage warnings, and rate-limit handling.
- [server/src/services/analysisService.ts](../server/src/services/analysisService.ts): Bridges `analysis/` (`analyzeProject`, `createDemoFixture`, `computeReverseImpact`) to typed service results.
- [server/src/services/reportService.ts](../server/src/services/reportService.ts): `MongooseReportStore` + `createReportService()` orchestrating persistence, transient sample fallback when DB is offline, session history capping (`20`), TTL expiry checks, and reanalysis.
- [server/src/models/Report.ts](../server/src/models/Report.ts): Mongoose `ReportModel` with compound session/repo/TTL indexes and `4 MiB` document guard.
- [server/src/middleware/session.ts](../server/src/middleware/session.ts): `repolens_sid` `HttpOnly`/`SameSite=Lax` cookie, SHA-256 `sessionHash` derivation, and same-origin CSRF guard.
- [server/src/middleware/rateLimiter.ts](../server/src/middleware/rateLimiter.ts): Dual IP + session rate limiter preventing cookie-less bypass with bounded bucket map size.
- [server/src/middleware/validateRequest.ts](../server/src/middleware/validateRequest.ts) & [server/src/middleware/errorHandler.ts](../server/src/middleware/errorHandler.ts): Request validation and uniform JSON error envelope.
- [server/src/controllers/reportController.ts](../server/src/controllers/reportController.ts) & [server/src/routes/reportRoutes.ts](../server/src/routes/reportRoutes.ts): REST endpoints `POST /api/reports`, `GET /api/reports`, `GET /api/reports/:id`, `GET /api/reports/:id/impact`, `DELETE /api/reports/:id`, and `POST /api/reports/:id/reanalyze`.

## CI & Containerization

- [GitHub Actions CI](../.github/workflows/ci.yml): Runs on pushes and pull requests with `contents: read` permissions, Node 24 LTS, `mongo:7` service container with healthcheck, `npm ci`, `npm run typecheck`, `REQUIRE_MONGO_TESTS=1 npm test`, `npm run build`, and `npm audit --omit=dev --audit-level=high`.
- [Dockerfile](../Dockerfile), [.dockerignore](../.dockerignore), & [docker-compose.yml](../docker-compose.yml): Multi-stage `node:24-alpine` build running as non-root user `node` (`HOST=0.0.0.0`), paired with `mongo:7` persistent storage and container health checks.

## Optional GitHub Account Persistence

Express handles GitHub OAuth redirects and exchanges authorization codes with PKCE (`S256`) server-side. The access token is used only for `GET /user` identity lookup, validated against numeric `githubId` + `login`, persisted into the `users` collection via `UserModel`, and immediately discarded. On `/api/reports`, `auth.identity` runs before guest session fallback, setting `sessionHash` (`accountOwner(githubId)`) with isolated `30`-day account retention while leaving guest `repolens_sid` cookies and guest history completely separate. See [API](API.md#github-sign-in) and [DATABASE](DATABASE.md#account-ownership--user--oauthsession-models).
