# RepoLens Static Analysis Engine

## Overview

The analysis engine (`analysis/`) converts in-memory `SourceFileInput[]` into JSON-serializable dependency graphs (`AnalysisResult`) and reverse-impact explanations (`ImpactResult`) without touching the host filesystem or executing analyzed code.

## Analysis Workflow

1. **Input validation & normalization** (`analysis/index.ts`, `analysis/paths.ts`):
   - Enforces `maxFiles` (`2,000`) and `maxFileBytes` (`1 MiB`).
   - Normalizes paths to repository-relative POSIX form, rejecting empty paths, null bytes, leading `/`, Windows drive prefixes (before and after normalization), `..` root escapes, and duplicate normalized paths.
   - Sorts files lexicographically for deterministic results independent of input order.
2. **AST parsing & syntax guards** (`analysis/parser.ts`):
   - Uses `ts.createSourceFile` (and an isolated in-memory `CompilerHost` for JS/JSX syntactic diagnostics).
   - Walks the AST iteratively (explicit stack) so deeply nested expressions do not overflow the JS call stack.
   - Validates declaration placement using TypeScript AST utilities (`ts.canHaveModifiers`, `ts.getModifiers`, parent `SourceFile`/`ModuleBlock`/`ModuleDeclaration` checks):
     - Rejects nested `ImportDeclaration`, `ExportDeclaration`, `ExportAssignment` (`export =`, `export default expr`), nested `ImportEqualsDeclaration`, and nested declarations carrying `ExportKeyword` or `DefaultKeyword` (`export const/let/var/function/class/interface/type/enum/namespace`, `export default function/class`).
     - Preserves top-level exports, ambient `declare module '...'` contexts, and legal TypeScript `namespace` / dotted `namespace A.B` members (while rejecting `export default` inside non-ambient namespaces and namespaces nested in blocks/functions).
   - When a file has any parse failure, all outgoing references and unsupported forms from that file are suppressed (`hasParseError: true`), while valid incoming edges from other files to that file are preserved.
3. **Supported Dependency Forms**:
   - Static `import` declarations (including `import type`, inline `type` specifiers, and side-effect imports).
   - Static re-exports (`export * from`, `export { ... } from`, `export type ... from`).
   - Literal TypeScript `ImportTypeNode` (`import('./mod').Type` and `typeof import('./mod')`, recording the `import` keyword position and `typeOnly: true`), including inside valid `export =` expressions.
   - Preserves raw escaped specifier text in evidence (`getRawStringLiteralText`) while using decoded literal text for lookup.
4. **Module Resolution** (`analysis/resolver.ts`):
   - Precedence for relative imports:
     1. Exact normalized file path match
     2. ESM JS-to-TS fallback when exact JS file is absent (`.js` → `.ts`/`.tsx`, `.jsx` → `.tsx`, `.mjs` → `.mts`, `.cjs` → `.cts`)
     3. Extensionless file probing (`.ts`, `.tsx`, `.js`, `.jsx`)
     4. Directory index probing (`/index.ts`, `/index.tsx`, `/index.js`, `/index.jsx`)
   - Separates `external`, `unsupported-scheme` (`https://`, `http://`, `file:`, `data:`, `blob:`, etc.), `alias` (`@/`, `~/`, `#`, `$name`), `ambiguous` (case-insensitive multi-match), `root-escape`, and `unresolved`.
5. **Edge Consolidation & Graph Algorithms** (`analysis/graph.ts`):
   - Consolidates multiple imports between `(from, to)` into one `StaticDependencyEdge` while retaining all sorted `ImportEvidence` sites (`line`, `column`, `specifier`, `kind`, `typeOnly`).
   - **Cycle detection**: Finds self-loops (`length === 1`), computes SCCs with iterative Tarjan's algorithm (`O(V + E)`), and runs canonical-start iterative DFS (`startNode` smallest in path) bounded by `maxCycles` (`100`), `maxCycleLength` (`20`), and `maxCycleSteps` (`10,000`, charging every inspected neighbor). Branch pruning for `maxCycleLength` skips only the over-length branch and keeps searching remaining branches.
   - **Reverse BFS impact analysis**: Starting from `normalizedTarget`, traverses reverse edges (`to -> from`) in sorted order up to `maxImpactVisited` (`5,000`) and `maxImpactDepth` (`100`).
     - Excludes `target` itself (`excludedSelf: true`).
     - Splits results into disjoint `direct` (`distance === 1`) and `indirect` (`distance >= 2`) sets.
     - Reconstructs shortest paths in import direction (`[affectedFile, ..., target]`) with matching `ImpactPathStep` evidence (`line`, `column`, `specifier`, `typeOnly` taken from the same site).
     - Accurately flags `truncated: true` only when an unseen importer exists at a boundary or when `maxEdges` dropped edges from the underlying analysis.

## Complexity Summary

| Stage | Complexity | Bounds |
|---|---|---|
| Parsing & extraction | `O(S)` in total source characters | `maxFiles = 2,000`, `maxFileBytes = 1 MiB` |
| Edge consolidation & sorting | `O(R log R)` in reference count | `maxEdges = 20,000` |
| Tarjan SCC | `O(V + E)` | Iterative stack |
| Elementary cycle witnesses | Bounded by `maxCycleSteps` | `maxCycles = 100`, `maxCycleLength = 20`, `maxCycleSteps = 10,000` |
| Reverse BFS impact | `O(V + E log V + P)` (`P` = returned path steps) | `maxImpactVisited = 5,000`, `maxImpactDepth = 100` |

## Public Contracts

- `analyzeProject(files: readonly SourceFileInput[], limitOverrides?: Partial<AnalysisLimits>): AnalysisResult`
- `computeReverseImpact(analysis, targetPath: string, limitOverrides?: Partial<AnalysisLimits>): ImpactResult`
- `createDemoFixture(): SourceFileInput[]`
- `normalizeProjectPath(rawPath: string): string`

All outputs are plain JSON-serializable objects and arrays (`JSON.parse(JSON.stringify(...))` lossless).

## Known Limitations

- Does not read `tsconfig.json` `paths`, bundler aliases, or `package.json` `exports`/`imports`.
- Does not inspect `node_modules` or fetch remote URL specifiers.
- Does not statically resolve dynamic `import(...)`, `require(...)`, `import = require(...)`, or `export =` targets (reported as `unsupportedForms`).
- Intended for documented repository dependency analysis rather than full TypeScript semantic type-checking.
