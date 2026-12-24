# RepoLens Technical Backlog

## Priority Legend
- **P0 (Critical)**: Blocks correctness, safety, or core feature integrity.
- **P1 (Major)**: Significant defect or missing milestone requirement.
- **P2 (Minor)**: Known limitation or low-impact edge case.
- **P3 (Optional)**: Nice-to-have enhancement or polish.

---

## Completed Milestones (Phases 1–7)
- **Phase 1 (Foundation)** & **Phase 2 (Dependency Engine)**: Approved / verified (`49/49` baseline tests).
- **Phase 3 (GitHub Integration, REST API & MongoDB Persistence)**: Implemented and verified (`60/60` tests passing across `7` suites).
- **Phase 4 (Interactive Frontend & Dependency Visualization)**: Implemented dark workspace UI (`66/66` tests passing across `9` suites).
- **Phase 5 (Security Hardening, CI/CD, Containerization & Delivery QA)**: Upgraded `mongoose` to `9.13.6` (`0` npm audit vulnerabilities), hardened dual IP+session rate limiting and atomic byte-budget reservation, added `.github/workflows/ci.yml` and multi-stage non-root `Dockerfile`/`docker-compose.yml`, and expanded tests (`70/70` passing).
- **Architecture Atlas Redesign (`feat/architecture-atlas-ui`)**: Warm architectural-paper frontend redesign, radial Impact Atlas rings, locally bundled IBM Plex Sans & JetBrains Mono fonts (`72/72` passing).
- **Phase 7 (GitHub OAuth Integration, Production Hardening & Account UI)**: Added Authorization Code + PKCE (`S256`) GitHub sign-in, persistent `User` model keyed by numeric `githubId`, guest vs account (`30`-day vs `7`-day) retention isolation, `avatars.githubusercontent.com` CSP allowance, Paper Atlas account menu, cross-tab sync, `SESSION_EXPIRED` / `ACCOUNT_UNAVAILABLE` recovery, and expanded OAuth + UI integration tests.

---

## Resolved Security Advisories

- **MongoDB Driver Advisories (`GHSA-qmhq-mh7j-xr7c`, `GHSA-77w5-j825-v4qm`, `GHSA-c5cf-gf4q-92vj`)**: Resolved by verifying API compatibility and upgrading `mongoose` from `8.x` to `9.13.6` (updating transitive `mongodb` driver to `~7.9`). `npm audit` and `npm audit --omit=dev` now report `0` vulnerabilities.

---

## Remaining Findings & Known Limitations

### P0 / P1
- None open in Phases 1–3.

### P2 (Minor Limitations & Maintenance Items)
1. **Path alias & `package.json` entrypoint resolution**: `tsconfig.json` `paths`, bundler aliases, and `package.json` fields (`main`, `exports`, `imports`) are not read by the resolver. Relative directory imports only probe `index.{ts,tsx,js,jsx}` per the documented path-only contract (`analysis/resolver.ts`, `docs/ANALYSIS_ENGINE.md`), while aliases are classified in `aliasImports` and unreferenced files stay unused. Confirmed during Code0 Activity 2 (e.g., `pricing/package.json` with `"main": "./custom.js"` resolves `./pricing` to `pricing/index.js` without warning).
2. **Dynamic & CommonJS module targets**: `import(...)`, `require(...)`, `import = require(...)`, and `export =` are reported in `unsupportedForms` rather than statically resolved.
3. **Bounded GitHub subset on larger repositories**: Anonymous GitHub ingestion caps at `30` source files, `128 KiB`/file, `1 MiB` total, and `25s` timeout (e.g., `Areeb8792/Alg-eCom` analyzed `30/78` supported files and explicitly reported partial coverage). Unauthenticated GitHub API rate limit is `60` requests/hour per IP unless `GITHUB_TOKEN` is configured on the server.
4. **Large-graph layout readability without server-side clustering**: Graphs beyond ~30 analyzed files (or denser cross-file coupling) rely on client-side 1-hop neighborhood, impact, or cycle filters and density label hiding; larger repository limits in future phases may benefit from collapsible folder-cluster nodes.

### P3 (Optional Improvements)
1. Optional `tsconfig.json` `baseUrl`/`paths` resolution.
2. Optional interactive folder-cluster collapsing in React Flow.

---

## Live OAuth Credential Requirement (External Configuration)

- Live end-to-end browser sign-in against `github.com` requires server environment configuration (`APP_ORIGIN`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`) from a GitHub OAuth App; until configured, RepoLens operates safely in guest mode and tests validate the complete OAuth lifecycle using realistic stubbed upstream GitHub responses against live MongoDB 7.
