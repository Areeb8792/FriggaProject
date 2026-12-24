# Code0 Activities Log

> **Status: Activities 1–3 logged and verified; follow-up prompts (Activities 4–7) awaiting candidate's additional Code0 sessions**
>
> The installed CodeZero VS Code extension (`frigga.code0` v2.3.7) only runs inside VS Code's Extension Host and does not expose a standalone CLI or external MCP endpoint for outside tools. Every Code0 response below is recorded after running the prompt in CodeZero Chat inside VS Code and verifying its claims against the actual source and tests.
>
> **Setup / tooling note (candidate-reported):** Initially, CodeZero's Code Mode failed in VS Code because the configured binary at `/usr/local/bin/codex` did not have a sibling `codex-code-mode-host`. Pointing `code0.providerPaths.codex` in VS Code user settings to `/home/areeb/.local/bin/codex` and reloading the window fixed the integration so Code0 could inspect files directly and produce the grounded responses below.

---

## Activity 1 — Understand the AST parser, explicit stack traversal, and invalid syntax handling

- **Relevant files:** `analysis/parser.ts`, `analysis/index.ts`, `analysis/resolver.ts`, `analysis/fixtures.ts`, `analysis/tests/dependencyEngine.test.ts`
- **Development problem:** I wanted to see how `parseSourceFile` reads TS/JS/JSX/TSX source without running any code, why it avoids normal recursion on the AST, and how invalid nested imports or exports get blocked before they pollute the dependency graph.
- **What Code0 contributed:**
  - Walked through `Checkout.tsx -> pricing.ts` from the 7-file demo (`analysis/fixtures.ts:33,35`): `ts.createSourceFile` parses with `setParentNodes = true` (`analysis/parser.ts:323`), JS/JSX files also pass through `collectJsSyntacticDiagnostics` using an in-memory host with `noResolve: true` (`analysis/parser.ts:269,334`), and `ts.isImportDeclaration` extracts both the raw `specifier` (`getRawStringLiteralText` at `analysis/parser.ts:81`) and decoded `lookupSpecifier` (`analysis/parser.ts:369`), which `analyzeProject` passes to `resolveSpecifier` (`analysis/index.ts:89,122`, `analysis/resolver.ts:172`).
  - Explained why `parseSourceFile` walks the AST with an explicit `stack` array and reverses each node's newly pushed `ts.forEachChild` slice (`analysis/parser.ts:364,568`): it keeps source-order pre-order traversal while preventing stack overflow on deep left-leaning trees like the 20,000-addition test (`dependencyEngine.test.ts:1185`). Distinguished that traversal guard from parser build crashes tested with 5,000 nested parentheses (`dependencyEngine.test.ts:1224`), where `ts.createSourceFile` throws and `formatParserException` (`analysis/parser.ts:243,330`) isolates the failure at the file boundary.
  - Mapped the placement checks for invalid nested syntax (`1232` for nested `ImportDeclaration`, `1233` for `ExportDeclaration`, `1184` for `ExportKeyword` modifiers via `getInvalidExportModifierDiagnostic` + `isValidNamespaceOrModuleContext`, `1258` for `default` exports, `1231` for `export =`), explained why `parseFailures.length > 0` discards `references` and `unsupportedForms` while keeping incoming edges (`hasParseError: true`), and contrasted `import()` / `require()` (`unsupportedForms`), `import('./pricing').T` (`static-import`, `typeOnly: true`), `export { x } from './pricing'`, and specifier-less `export { x }`.
- **Verification checks run:**
  - Read and cross-checked `analysis/parser.ts`, `analysis/index.ts`, `analysis/resolver.ts`, `analysis/graph.ts`, `analysis/fixtures.ts`, and `analysis/tests/dependencyEngine.test.ts` (line citations verified, including tests at lines `598`, `1185`, `1224`, and `1550–1699`).
  - Reproduced the scenarios in memory via `parseSourceFile` and `analyzeProject`: `Checkout.tsx -> pricing.ts` produced `{ line: 1, column: 1, specifier: './pricing', typeOnly: false }`; `import './target'` + `function f() { export const value = 1; }` flagged `code: 1184` at `3:3`, suppressed `broken.ts -> target.ts`, kept `incoming.ts -> broken.ts`, and returned `['incoming.ts']` for `computeReverseImpact(res, 'broken.ts')`; mixed forms returned `unsupportedForms` for `import()` and `require()`, a `typeOnly: true` edge for `import('./target').Ok`, a re-export edge for `export ... from`, and no edge for `export { local }`.
  - Ran `npm run typecheck` and `npm test`.
- **Discrepancies & omissions found:**
  - The pasted Code0 transcript included one truncated bash command (`/bin/bash -lc "rg --files /home/areeb/my_person…`) and five plain-text link labels (`Context helper`, etc.) whose raw link targets were not preserved in plain text; verification matched those descriptions directly to `isTopLevelOrAmbientModuleContext`, `isValidNamespaceOrModuleContext`, `getInvalidExportModifierDiagnostic`, `ts.isExportAssignment`, `analysis/parser.ts:580-586`, and `dependencyEngine.test.ts:1557-1699`.
  - Code0 cited `analysis/resolver.ts:172` (where `resolveRelativeBase` is called inside `resolveSpecifier`, which begins at line `132`), and omitted three minor implementation details: `collectJsSyntacticDiagnostics` also has its own `try/catch` (`analysis/parser.ts:336-340`), `ts.isImportEqualsDeclaration` (`analysis/parser.ts:479-491`) allows legal namespace context (`isValidNamespaceOrModuleContext`), and `require(...)` is matched syntactically by identifier name (`analysis/parser.ts:554`) regardless of arguments or shadowing.
- **Outcome:** Confirmed Code0's AST, stack-traversal, and invalid-placement explanation is accurate against the codebase and tests; no parser code changes needed. _(Checks were run via assistant tooling; candidate's own manual takeaways remain to be confirmed.)_

---

## Activity 2 — Module resolution, extension precedence, and repository boundary handling

- **Relevant files:** `analysis/resolver.ts`, `analysis/paths.ts`, `analysis/index.ts`, `analysis/tests/dependencyEngine.test.ts`
- **Development problem:** I wanted to see why `./pricing.js` resolves to `pricing.ts` when no JS file exists, how ties break across `.ts`, `.tsx`, and `.js`, how `../../../../` and `./C:/app.ts` are stopped at the repo boundary, and whether a realistic case can make the resolver disagree with a project's build config.
- **What Code0 contributed:**
  - Traced `resolveRelativeBase` (`analysis/paths.ts:164`) -> `buildCandidatePaths` (`analysis/resolver.ts:84,101`) -> `JS_TO_TS_FALLBACKS` (`analysis/resolver.ts:31`): `./pricing.js` probes `.js`, `.ts`, `.tsx` (picking `.ts` if alone, or `.js` while shadowing `.ts`/`.tsx`), whereas extensionless `./pricing` probes exact -> `.ts`, `.tsx`, `.js`, `.jsx` -> `index.*` (`analysis/resolver.ts:12`, `analysis/paths.ts:4`), trailing `/` goes straight to `index.*`, and explicit `.ts` is exact-only.
  - Explained `buildModuleIndex` (`analysis/resolver.ts:45`) and `resolveSpecifier` (`analysis/resolver.ts:180,199`): exact matches emit one edge plus `shadowedCandidates` warnings (`analysis/index.ts:152`); missing exact matches fall back to lowercase `byLower` (`1` match -> `unresolved` casing hint; `>1` -> `ambiguous`).
  - Distinguished `normalizeProjectPath` input errors (`analysis/paths.ts:24`, `analysis/index.ts:62`) from import `rootEscapeImports` (`analysis/index.ts:191`): `../../../../` from `src/entry.ts` empties the segment stack in `resolveRelativeBase` (`analysis/paths.ts:176`), `./C:/app.ts` from root `entry.ts` exposes `C:/app.ts` to `hasWindowsDrivePrefix` (`analysis/paths.ts:12,127,195`), while `./C:/app.ts` from `src/entry.ts` becomes `src/C:/app.ts` (`unresolved`) unless `../C:/app.ts` pops `src`.
  - Flagged a realistic mismatch case: importing `./pricing` when `pricing/package.json` has `"main": "./custom.js"` alongside `pricing/custom.js` and `pricing/index.js`. RepoLens picked `pricing/index.js` with no warning because `buildCandidatePaths` (`analysis/resolver.ts:119`) never reads `package.json`. Cited tests in `dependencyEngine.test.ts:151, 626, 718, 743, 755, 845, 980`.
- **Verification checks run:**
  - Read and verified every cited line in `analysis/paths.ts`, `analysis/resolver.ts`, `analysis/index.ts`, and `analysis/tests/dependencyEngine.test.ts`.
  - Reproduced every case with in-memory `analyzeProject` fixtures:
    - `./pricing.js` (only `src/pricing.ts`) -> `src/pricing.ts`, `0` warnings; with `.js/.ts/.tsx` -> `src/pricing.js`, shadowed `['src/pricing.ts', 'src/pricing.tsx']`.
    - `./pricing` with `.js/.ts/.tsx` -> `src/pricing.ts`, shadowed `['src/pricing.tsx', 'src/pricing.js']`; `./Pricing` vs `pricing.ts` -> `unresolved` (`['pricing.ts']`).
    - Boundary checks: `entry.ts` `./C:/app.ts`, `src/entry.ts` `../../../../`, and `src/entry.ts` `../C:/app.ts` -> `rootEscapeImports`; `src/entry.ts` `./C:/app.ts` -> `unresolvedImports`.
    - `package.json` example: **actual RepoLens observation** resolved `import './pricing'` to `pricing/index.js` with `0` warnings and indexed `pricing/package.json` as `language: "unknown"`. Any expectation that `pricing/custom.js` wins comes only from Code0's hypothetical build setup (`"main"` honored by a bundler/runtime), not from RepoLens's contract (`analysis/resolver.ts:12-22`, `docs/ANALYSIS_ENGINE.md`).
  - Ran `npm run typecheck` and `npm test`.
- **Discrepancies & omissions found:**
  - Code0 focused on `.js` fallback; `JS_TO_TS_FALLBACKS` (`analysis/resolver.ts:31-36`) also maps `.jsx -> .tsx`, `.mjs -> .mts`, and `.cjs -> .cts`.
  - `buildCandidatePaths` also handles an empty `candidateBase` (root `'./'` or `'.'`) by probing `index.{ts,tsx,js,jsx}` (`analysis/resolver.ts:87-92`).
- **Outcome:** Confirmed all resolver, precedence, and boundary findings. Classified directory `package.json` `"main"` handling as a documented path-only scope limitation rather than a defect, and added it to `docs/TECHNICAL_BACKLOG.md` (P2 item 1) without altering resolver code. _(Checks were run via assistant tooling; candidate's own manual takeaways remain to be confirmed.)_

---

## Activity 3 — Verify reverse BFS change-impact paths on the 7-file sample

- **Relevant files:** `analysis/graph.ts`, `analysis/fixtures.ts`, `analysis/tests/dependencyEngine.test.ts`
- **Development problem:** For the assessment demo, I needed to explain cleanly why selecting `pricing.ts` marks 3 files as direct and 2 as indirect, why `pricing.ts` does not appear in its own impact set, why the `pricing.ts <-> tax.ts` cycle does not loop forever, and why `App.tsx` reports a specific shortest path through `Cart.tsx` instead of `Checkout.tsx`.
- **Original prompt provided to Code0:**
  `Trace computeReverseImpact in analysis/graph.ts on the 7-file demo in analysis/fixtures.ts when targetPath is 'pricing.ts'. Why are Checkout.tsx, Cart.tsx, and tax.ts direct while App.tsx and analytics.ts are indirect, why is pricing.ts excluded from its own impact, and why does App.tsx report ['App.tsx', 'Cart.tsx', 'pricing.ts'] instead of going through Checkout.tsx?`
- **What Code0 investigated & found:**
  - Inspected `analysis/graph.ts` and ran `computeReverseImpact` in memory against the 7-file demo without modifying files, confirming that `pricing.ts` returns 3 direct importers (`Cart.tsx`, `Checkout.tsx`, `tax.ts`) and 2 indirect importers (`App.tsx`, `analytics.ts`), where "affected" strictly means having a static import chain to `pricing.ts` rather than guaranteeing runtime impact.
  - Explained why traversal walks backward using `buildReverseAdjacency` (`analysis/graph.ts:48`): it groups `edge.from` callers under each `edge.to` target and sorts each importer list lexicographically so `pricing.ts` yields `[Cart.tsx, Checkout.tsx, tax.ts]`.
  - Stepped through the FIFO `queue` / `head` reverse BFS trace (`analysis/graph.ts:359`): `pricing.ts` is enqueued at distance `0`, dequeued first to enqueue `Cart.tsx`, `Checkout.tsx`, and `tax.ts` at distance `1`, and those nodes then discover `App.tsx` (via `Cart.tsx`, distance `2`) and `analytics.ts` (via `Checkout.tsx`, distance `2`), leaving isolated `help.ts` untouched and splitting `distance === 1` into `direct` vs `> 1` into `indirect` (`analysis/graph.ts:424`).
  - Explained cycle termination and self-exclusion: `visited` starts with `pricing.ts` (`analysis/graph.ts:333`) while `distanceMap` starts empty, and each importer is marked visited at discovery before enqueueing (`analysis/graph.ts:375,385`), so when `tax.ts` points back to `pricing.ts`, `visited.has(importer)` skips it and `pricing.ts` never enters `distanceMap`.
  - Explained deterministic shortest-path tie-breaking for `App.tsx`: `Cart.tsx` sorts before `Checkout.tsx` in `pricing.ts`'s sorted reverse adjacency list, so BFS pops `Cart.tsx` first, sets `nextHop[App.tsx] = Cart.tsx` (first-discovery shortest hop), and `buildAffectedFile` (`analysis/graph.ts:394`) later reconstructs `['App.tsx', 'Cart.tsx', 'pricing.ts']`, pointing to line `2` of `App.tsx` (`import { Cart } from './Cart'`) rather than line `1` (`Checkout`).
- **Verification checks independently run (via assistant tooling):**
  - Read `analysis/graph.ts` (`1-90`, `280-445`), `analysis/fixtures.ts` (`1-114`), and `analysis/tests/dependencyEngine.test.ts` (`1-125`).
  - Executed `computeReverseImpact(analyzeProject(createDemoFixture()), 'pricing.ts')` directly in memory via `node --import tsx`: confirmed `directPaths: ['Cart.tsx', 'Checkout.tsx', 'tax.ts']`, `indirectPaths: ['App.tsx', 'analytics.ts']`, `excludedSelf: true`, `truncated: false`, `note: 'Static import evidence only; not a runtime guarantee.'`, `App.tsx` path `['App.tsx', 'Cart.tsx', 'pricing.ts']` with step 1 on line `2`, column `1` (`./Cart`) and step 2 on line `1`, column `1` (`./pricing`), and `analytics.ts` path `['analytics.ts', 'Checkout.tsx', 'pricing.ts']` with step 1 on line `1`, column `1` (`./Checkout`).
  - Verified the matching regression assertions in `analysis/tests/dependencyEngine.test.ts:25-121` and `DEMO_FIXTURE_EXPECTED` in `analysis/fixtures.ts:105-114`.
- **Discrepancies & omissions found:**
  - As with Activities 1 and 2, the pasted Code0 transcript included truncated command snippets (`nl -ba analysis/graph.ts | sed -…`, `TSX_DISABLE_CACHE=1 node --impor…`) and plain-text link labels whose underlying URL targets were stripped.
  - Code0 cited `analysis/graph.ts:330` (`buildReverseAdjacency`) for initialization—the actual `visited`, `distanceMap`, `nextHopInImportDirection`, and `queue` setup is at lines `333-338`—and cited `385` for both `visited.add` and distance/next-hop writes (specifically `385-387`, after the `visited.has` guard at `376`).
  - Code0 omitted the reverse-BFS safety caps (`maxImpactDepth` at `analysis/graph.ts:366` and `maxImpactVisited` at `analysis/graph.ts:378`), post-traversal sorting by distance and ASCII lexicographical order `compareLex` (`analysis/graph.ts:433-434`), and the detail that `compareLex` orders uppercase names before lowercase names (`Cart.tsx` before `analytics.ts` and `Cart.tsx` before `Checkout.tsx`).
- **Outcome:** Confirmed Code0's reverse-BFS explanation, queue dry run, cycle-stoppage reasoning, self-exclusion check, and `App.tsx -> Cart.tsx -> pricing.ts` shortest-path trace are accurate against `analysis/graph.ts` and the test suite; no implementation changes needed. _(Checks and in-memory reproduction were executed via assistant tooling; candidate's personal walkthrough notes remain their own.)_

---

## Activity 4 — Find a missing regression test or edge case in the dependency engine

- **Relevant files:** `analysis/tests/dependencyEngine.test.ts`, `analysis/parser.ts`, `analysis/resolver.ts`
- **Development problem:** We already have 43 tests for the dependency engine, and I want to check if there is a realistic JS/TS edge case or resolution corner case we still have not tested.
- **Suggested prompt for Code0:**
  `Look at analysis/parser.ts, analysis/resolver.ts, and analysis/tests/dependencyEngine.test.ts. Suggest one realistic JS/TS import or export edge case that is either missing a test or handled unexpectedly, and state what the current code would actually output for it.`
- **Code0's actual suggestions:** _Pending — awaiting Code0 response from VS Code._
- **Independent investigation:** _Pending._
- **Accepted or rejected recommendations:** _Pending._
- **Verification performed:** _Pending._
- **Final outcome:** _Pending._
- **Developer experience and limitations:** _Pending._

---

## Activity 5 — Trace `POST /api/reports` end-to-end (Phase 3 backend flow)

- **Relevant files:** `server/src/routes/reportRoutes.ts`, `server/src/controllers/reportController.ts`, `server/src/middleware/validateRequest.ts`, `server/src/middleware/session.ts`, `server/src/services/githubService.ts`, `server/src/services/reportService.ts`, `server/src/models/Report.ts`, `shared/types.ts`
- **Development problem:** Before starting the React frontend in Phase 4, I want to verify the full lifecycle of creating a GitHub report, how session cookies protect saved reports, and what happens when MongoDB is offline.
- **Suggested prompt for Code0:**
  `Trace POST /api/reports from server/src/routes/reportRoutes.ts through validation, session handling, GitHub fetching, static analysis, MongoDB persistence, and the final JSON response. Point out where private repos or oversized repos are blocked, how Session B is stopped from reading Session A's report, and what happens if MongoDB is disconnected.`
- **Code0's actual suggestions:** _Pending — awaiting Code0 response from VS Code._
- **Independent investigation:** _Pending._
- **Accepted or rejected recommendations:** _Pending._
- **Verification performed:** _Pending._
- **Final outcome:** _Pending._
- **Developer experience and limitations:** _Pending._

---

## Activity 6 (Priority Next Option — Frontend) — Trace file selection, impact API calls, and stale-request protection

- **Relevant files:** `client/src/hooks/useRepoLensWorkspace.ts`, `client/src/api/reports.ts`, `client/src/components/graph/DependencyGraphView.tsx`
- **Development problem:** I want to be able to explain in an interview how clicking a file in the explorer updates both the backend `/impact` data and the React Flow graph highlights without letting an older slow response overwrite a newer file selection.
- **Suggested prompt for Code0:**
  `Walk me through what happens in client/src/hooks/useRepoLensWorkspace.ts when I switch quickly from Cart.tsx to pricing.ts while MongoDB is either online or offline. How do impactAbortRef and impactSeqRef stop a stale response from overwriting newer UI state, and how does pricing.ts then get highlighted in DependencyGraphView.tsx?`
- **Code0's actual suggestions:** _Pending — candidate prompt ready for CodeZero Chat._
- **Verification performed:** _Pending._
- **Final outcome:** _Pending._

---

## Activity 7 (Priority Next Option — Security) — Review rate-limit bypass & concurrent byte-budget fixes

- **Relevant files:** `server/src/middleware/rateLimiter.ts`, `server/src/middleware/session.ts`, `server/src/services/githubService.ts`, `server/tests/reportsApi.test.ts`
- **Development problem:** During Phase 5 security hardening, we caught a cookie-less rate-limit bypass (`hasExistingSession`) and a concurrent GitHub blob byte-budget overshoot risk. I want to walk through how both fixes work so I can defend our security design clearly.
- **Suggested prompt for Code0:**
  `Inspect server/src/middleware/session.ts, server/src/middleware/rateLimiter.ts, and server/src/services/githubService.ts. Explain why keying rate limits only on a freshly minted sessionHash allowed cookie-less bypasses, how dual ip + sid bucketing fixes that, and how reservedBytes in fetchRepositoryForAnalysis bounds concurrent GitHub blob downloads.`
- **Code0's actual suggestions:** _Pending — candidate prompt ready for CodeZero Chat._
- **Verification performed:** _Pending._
- **Final outcome:** _Pending._
