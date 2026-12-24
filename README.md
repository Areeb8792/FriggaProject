# RepoLens

RepoLens is a full-stack TypeScript MERN repository intelligence and architecture visualization platform built around a practical engineering question:

> **If I change this file, which other files should I check, and why?**

Every dependency, circular dependency witness, and change-impact path in RepoLens is derived strictly from deterministic static TypeScript AST parsing (file path and 1-based import location), never from guesswork or runtime execution of analyzed code.

---

## Core Features

1. **Public GitHub Analysis & Built-in Sample**: Submit `https://github.com/owner/repository` (or `owner/repository`) pinned to the default branch commit SHA, or launch the built-in 7-module demonstration (`repolens/sample-checkout`).
2. **Searchable File Explorer**: Browse analyzed files in a deterministic POSIX hierarchy with live path filtering (preserving selection awareness), parse-error indicators, and circular-dependency badges.
3. **Interactive Topology & Radial Impact Atlas**: Toggle seamlessly between directed Dagre topology (`Topology`) and a concentric reverse-dependency map (`Impact Atlas`) using rectangular module cards, dynamic BFS ring radii (`1 HOP`, `2 HOPS`, ...), collision-free circular barycenter ordering, direct/cycle steel-and-copper edge encoding, border-clipped arrows, an isolated-modules bay, and an accessible dependency table.
4. **Reverse-BFS Change Impact**: Inspect direct (1-hop) and indirect (2+ hops) importers in the hairline-divided `Impact Inspector` and collapsible shortest-path evidence drawer, excluding the selected file itself.
5. **Circular Dependency Inspector**: Detect real closed directed cycle paths via Tarjan's SCC algorithm + canonical bounded DFS, highlighted in copper-orange.
6. **Diagnostics Workspace**: Separates unresolved imports, ambiguous casing matches, shadowed resolution candidates, dynamic/CommonJS forms, parse failures, and root-escape/alias warnings from ordinary external packages in a clean technical inspection table.
7. **Guest and GitHub Account History**: Explore public repositories immediately as a guest (browser-scoped `repolens_sid`, 7-day default TTL) or sign in optionally with GitHub OAuth (30-day default TTL synced by immutable GitHub user ID across browsers). Guest and account report histories remain strictly isolated and neither deletes nor auto-merges the other (default cap: 20 reports per scope).

---

## Screenshots (Architecture Atlas — Paper Edition)

### Impact Atlas (`pricing.ts` Selected — 3 Direct, 2 Indirect, `tax.ts` Cycle, `help.ts` Isolated)
![RepoLens Impact Atlas](docs/screenshots/impact-atlas.png)

### Interactive Dependency Topology (`pricing.ts <-> tax.ts` Copper Return Arc)
![RepoLens Dependency Topology](docs/screenshots/dependency-graph.png)

### Architectural Specification Overview (7-File Sample)
![RepoLens Repository Overview](docs/screenshots/overview.png)

### Circular Dependency Witness (`pricing.ts -> tax.ts -> pricing.ts`)
![RepoLens Circular Dependencies](docs/screenshots/circular-dependencies.png)

### Diagnostics Inspection Table
![RepoLens Diagnostics](docs/screenshots/diagnostics.png)

### Session Report History
![RepoLens Report History](docs/screenshots/history.png)

### Saved Partial GitHub Report (`Areeb8792/Alg-eCom` — 30 of 78 Files)
![RepoLens GitHub Analysis](docs/screenshots/github-analysis.png)

### Responsive Mobile Workspace (`390×844`)
![RepoLens Mobile Workspace](docs/screenshots/mobile.png)

---

## Technology Stack & Architecture

- **Frontend**: React 19, TypeScript, Vite, `@xyflow/react`, `@dagrejs/dagre`, `lucide-react`, bundled local `@fontsource/ibm-plex-sans` & `@fontsource/jetbrains-mono`
- **Backend**: Node.js 24 LTS, Express 5, Zod 4, Helmet, Mongoose 9
- **Database**: MongoDB 7 (rootless Podman or Docker Compose)
- **Analysis Engine**: Pure in-memory TypeScript 5.8 compiler API (`analysis/`) decoupled from HTTP, MongoDB, GitHub, and React
- **Shared Contracts**: Canonical serializable TypeScript interfaces in [shared/types.ts](shared/types.ts)

### Data Flow

```text
React UI (client/)
   │  same-origin fetch + repolens_sid (guest) / repolens_acct (GitHub) + AbortController
   ▼
Express API (server/src/)
   ├─ /api/auth/*     ──► GitHub OAuth PKCE S256 -> users & oauthsessions collections (no stored tokens)
   ├─ POST /api/reports ─► GitHub REST Client (api.github.com, pinned commit SHA)
   │                             │
   │                             ▼
   │                        Static Engine (analysis/: TS AST -> Resolver -> Tarjan SCC)
   │                             │
   │                             ▼
   │                        MongoDB 7 (reports collection, SHA-256 sessionHash: 7d guest / 30d account)
   └─ GET /api/reports/:id/impact?file=... ──► computeReverseImpact() (Reverse BFS)
```

---

## AST Analysis, Resolution & Graph Algorithms

- **Iterative AST Parsing ([analysis/parser.ts](analysis/parser.ts))**: Uses `ts.createSourceFile` (plus an isolated in-memory `CompilerHost` for `.js`/`.jsx` syntactic checks) walked with an explicit stack + child reversal (`pre-order`) to avoid call-stack overflow on deep expressions, validates nested import/export declaration placement, and suppresses outgoing edges from syntactically broken files while preserving valid incoming references.
- **Deterministic Module Resolution ([analysis/resolver.ts](analysis/resolver.ts), [analysis/paths.ts](analysis/paths.ts))**: Blocks `/` paths, Windows drive prefixes, and `..` root escapes; probes exact match -> ESM `.js`/`.jsx`/`.mjs`/`.cjs` fallback to TypeScript -> extensionless `.ts`/`.tsx`/`.js`/`.jsx` -> directory `/index.*`; uses an exact `Set` and lowercase `Map` for shadowed candidate warnings vs. case-insensitive ambiguity.
- **Graph Algorithms ([analysis/graph.ts](analysis/graph.ts))**:

| Stage | Algorithm / Structure | Complexity / Bounds |
|---|---|---|
| AST parsing | Explicit-stack pre-order AST walk | `O(S)` in source characters (`maxFiles = 2,000`, `maxFileBytes = 1 MiB`) |
| Edge consolidation | Sorted `Map` keyed by `from\0to` | `O(R log R)` (`maxEdges = 20,000`) |
| Strongly connected components | Iterative Tarjan SCC | `O(V + E)` |
| Cycle witnesses | Canonical-start bounded elementary DFS | Bounded by `maxCycles = 100`, `maxCycleLength = 20`, `maxCycleSteps = 10,000` |
| Change impact | Reverse-adjacency BFS + shortest import paths | `O(V + E log V + P)` (`maxImpactVisited = 5,000`, `maxImpactDepth = 100`) |

---

## REST API Endpoints

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/health` | Process liveness check (`200`) |
| `GET` | `/api/ready` | MongoDB readiness check (`200` connected / `503` disconnected) |
| `POST` | `/api/reports` | Analyze built-in sample or public GitHub repo (`201` saved / `200` transient fallback) |
| `GET` | `/api/reports?page=1&limit=10` | Paginated lightweight summaries owned by caller's session |
| `GET` | `/api/reports/:id` | Full saved report detail (enforces session ownership and expiry) |
| `GET` | `/api/reports/:id/impact?file=...` | Compute reverse impact from stored report (or `sample` / `sample-transient`) |
| `DELETE` | `/api/reports/:id` | Delete a session-owned report (`204`) |
| `POST` | `/api/reports/:id/reanalyze` | Re-fetch latest default-branch commit for a GitHub report (preserves old snapshot) |
| `GET` | `/api/auth/me` | Return GitHub sign-in status, optional profile metadata, saved count, and retention rules |
| `GET` | `/api/auth/github` | Initiate Authorization Code + PKCE (`S256`) GitHub redirect with browser binding |
| `GET` | `/api/auth/github/callback` | Exchange OAuth grant server-side, upsert `User`, issue `repolens_acct`, redirect to app |
| `POST` | `/api/auth/logout` | Revoke active browser's account session (`Origin` + `X-RepoLens: logout`, `204`) |

See [docs/API.md](docs/API.md) and [docs/openapi.json](docs/openapi.json) for full schemas and error codes.

---

## Optional GitHub sign-in

The default installation works without GitHub credentials. Guests can run the demo, analyze public repositories and reopen saved reports in the same browser.

1. [Register a dedicated OAuth App](https://github.com/settings/applications/new). For Vite use homepage `http://localhost:5173` and callback `http://localhost:5173/api/auth/github/callback`. For Compose use port 3001 for both. Use separate apps for local and public environments.
2. Set `APP_ORIGIN` to the exact browser origin without a trailing slash. Set `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` in the server environment or an untracked local .env. Never use VITE_ prefixes. Start MongoDB and restart the application. Use HTTPS for public instances and preserve the original Host header at your proxy.
3. Choose **Sign in with GitHub**. No private repository permissions are requested. Signing in does not change GitHub ingestion quotas or grant private repository access. The optional server-side GITHUB_TOKEN remains separate.
4. To verify, save a guest sample, sign in and save another report. Sign in with the same account in a second browser and check History. Sign out and confirm the first browser returns to its original guest history. Also test denial, expired sessions and another account before deployment.

See [authentication design and endpoints](docs/API.md#github-sign-in). The repository screenshots depict the workspace in guest mode (including **Sign in with GitHub** in [impact-atlas.png](docs/screenshots/impact-atlas.png)).

| Capability | Guest Mode | GitHub Account |
|---|---|---|
| 7-File Sample & Public GitHub Analysis | Yes | Yes |
| Dependency Topology, Impact Atlas, Cycles & Diagnostics | Yes | Yes |
| Report Persistence Scope | Browser cookie (`repolens_sid`) | Stable numeric `githubId` |
| Report Retention TTL (Default) | `7` days | `30` days |
| Cross-Browser History & Multi-Device Access | No (browser-only) | Yes |
| Account Logout & Single-Browser Revocation | N/A | Yes (restores isolated guest history) |

## Installation & Execution

### Local Node.js Development & Production
Prerequisites: Node.js `>=24 <25` (verified on `v24.24.0`), npm (`11.21.3`), and optional MongoDB 7 (e.g., rootless Podman `repolens-mongo` on `127.0.0.1:27017`).

```bash
npm ci
cp .env.example .env   # optional; set MONGODB_URI=mongodb://127.0.0.1:27017/repolens
podman start repolens-mongo

# Development (Express API watch + Vite dev proxy on :5173)
npm run dev

# Production build & same-origin server on :3001
npm run typecheck
npm run build
npm start
```

### Docker / Container Execution
Includes a multi-stage, non-root [Dockerfile](Dockerfile), [.dockerignore](.dockerignore), and [docker-compose.yml](docker-compose.yml) with persistent MongoDB storage and container health checks:

```bash
docker compose up --build
# Application listening at http://127.0.0.1:3001
```

### Environment Variables ([.env.example](.env.example))
- `HOST` (default `127.0.0.1`; containers set `0.0.0.0`), `PORT` (default `3001`), `NODE_ENV` (`development` | `production` | `test`)
- `MONGODB_URI` (local connection string; leave empty to run sample mode without MongoDB)
- `GITHUB_TOKEN` (optional server-side token for higher public GitHub rate limits; never sent to client or logs)
- `GITHUB_MAX_FILES` (`30`), `GITHUB_MAX_FILE_BYTES` (`131072`), `GITHUB_MAX_TOTAL_BYTES` (`1048576`), `GITHUB_CONCURRENCY` (`3`), `GITHUB_TIMEOUT_MS` (`25000`)
- `MAX_REPORTS_PER_SESSION` (`20`), `REPORT_TTL_DAYS` (`7`), `ACCOUNT_REPORT_TTL_DAYS` (`30`), `OAUTH_SESSION_TTL_DAYS` (`7`), `SESSION_COOKIE_NAME` (`repolens_sid`), `TRUST_PROXY` (`false`)
- Optional OAuth (`APP_ORIGIN`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`): leave empty to run strictly in guest mode

---

## Automated Testing & CI

```bash
npm run typecheck                       # TypeScript checks (server, analysis, shared, React client, tests)
REQUIRE_MONGO_TESTS=1 npm test          # Full 78-test / 11-suite run including strict MongoDB & OAuth integration
npm run test:client                     # Frontend utility & JSDOM React workspace component tests
npm audit --omit=dev --audit-level=high # Production dependency vulnerability audit (0 vulnerabilities)
```

CI runs on pushes and pull requests via [.github/workflows/ci.yml](.github/workflows/ci.yml) with a live `mongo:7` service container and strict `REQUIRE_MONGO_TESTS=1`.

---

## Security & Known Limitations

- **Security design**: Analyzed repository code is never executed or installed; repository ingestion requests target only `https://api.github.com` with `redirect: 'manual'` and atomic response/byte-budget caps; private repositories are rejected; authentication uses Authorization Code + PKCE (`S256`) with single-use browser-bound grants, immutable `githubId` ownership, and zero stored OAuth access tokens; `repolens_sid` / `repolens_acct` cookies use `HttpOnly`/`SameSite=Lax`, SHA-256 server-side hashing, and same-origin CSRF guards; Helmet CSP locks images to `'self' data: https://avatars.githubusercontent.com`; dual IP + session rate limiting prevents cookie-less limit bypasses; `mongoose@9.13.6` keeps `npm audit` at `0` vulnerabilities.
- **Known limitations**: Path-only module resolution does not read `tsconfig.json` `paths` or `package.json` `main`/`exports`/`imports`; dynamic `import(...)`, `require(...)`, `import = require(...)`, and `export =` are reported in diagnostics rather than statically resolved; anonymous GitHub analysis caps at `30` source files per snapshot (`60` GitHub requests/hr per IP without `GITHUB_TOKEN`) and clearly marks partial coverage.

---

## AI-Assisted Development (Frigga CodeZero)

RepoLens documents genuine investigations conducted in the Frigga CodeZero (`frigga.code0`) VS Code extension in [docs/CODE0_ACTIVITIES.md](docs/CODE0_ACTIVITIES.md), verifying every suggestion independently against the codebase and tests:
- **Completed & verified**: AST stack traversal and invalid nested export handling (Activity 1); module resolution precedence, root-escape guards, and identification of the documented `package.json` `main` scope limit (Activity 2); reverse BFS queue trace, cycle termination, self-exclusion, and shortest-path tie-breaking on the 7-file `pricing.ts` demo (Activity 3).
- Full prompts and independent codebase/test verification are recorded in [docs/CODE0_ACTIVITIES.md](docs/CODE0_ACTIVITIES.md).

---

## Documentation Index

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — module boundaries, backend & frontend architecture, CI, and containers
- [docs/ANALYSIS_ENGINE.md](docs/ANALYSIS_ENGINE.md) — AST parser, resolution, cycles, impact BFS, and complexity
- [docs/API.md](docs/API.md) & [docs/openapi.json](docs/openapi.json) — REST contracts and OpenAPI 3.0.3 schema
- [docs/DATABASE.md](docs/DATABASE.md) — Mongoose `Report` schema, indexes, TTL, and session isolation
- [docs/TECHNICAL_BACKLOG.md](docs/TECHNICAL_BACKLOG.md) — prioritized findings, resolved advisories, and remaining scope
- [docs/PROGRESS.md](docs/PROGRESS.md) — milestone history and latest verification snapshot
- [docs/CODE0_ACTIVITIES.md](docs/CODE0_ACTIVITIES.md) — genuine Frigga CodeZero activity log
