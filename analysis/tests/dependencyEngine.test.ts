import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  AnalysisError,
  DEMO_FIXTURE_EXPECTED,
  analyzeProject,
  computeReverseImpact,
  createDemoFixture,
  normalizeProjectPath,
} from '../index.js';

function assertContiguousCycle(
  cycleNodes: readonly string[],
  edgePairs: ReadonlySet<string>,
): void {
  assert.ok(cycleNodes.length >= 2, 'Cycle witness must have at least 2 entries (closed walk)');
  assert.equal(cycleNodes[0], cycleNodes[cycleNodes.length - 1], 'Cycle witness must be closed');
  for (let i = 0; i < cycleNodes.length - 1; i += 1) {
    const pair = `${cycleNodes[i]}->${cycleNodes[i + 1]}`;
    assert.ok(edgePairs.has(pair), `Missing directed edge in cycle witness: ${pair}`);
  }
}

describe('RepoLens Milestone 2 — demo fixture', () => {
  it('analyzes the original seven-module fixture with 7 edges, 1 two-file cycle, and accurate pricing.ts impact', () => {
    const result = analyzeProject(createDemoFixture());

    assert.equal(result.stats.fileCount, DEMO_FIXTURE_EXPECTED.fileCount);
    assert.equal(result.stats.edgeCount, DEMO_FIXTURE_EXPECTED.edgeCount);
    assert.equal(result.stats.parseFailureCount, 0);
    assert.equal(result.stats.unresolvedCount, 0);
    assert.equal(result.stats.externalCount, 0);
    assert.equal(result.stats.unsupportedSchemeCount, 0);
    assert.equal(result.stats.aliasCount, 0);
    assert.equal(result.stats.ambiguousCount, 0);
    assert.equal(result.stats.rootEscapeCount, 0);
    assert.equal(result.stats.unsupportedCount, 0);
    assert.equal(result.truncated, false);

    const edgePairs = new Set(result.edges.map((edge) => `${edge.from}->${edge.to}`));
    assert.deepEqual(
      [...edgePairs],
      [
        'App.tsx->Cart.tsx',
        'App.tsx->Checkout.tsx',
        'Cart.tsx->pricing.ts',
        'Checkout.tsx->pricing.ts',
        'analytics.ts->Checkout.tsx',
        'pricing.ts->tax.ts',
        'tax.ts->pricing.ts',
      ],
    );

    // Every edge records 1-based line, 1-based column, and original specifier.
    for (const edge of result.edges) {
      assert.ok(edge.location.line >= 1);
      assert.ok(edge.location.column >= 1);
      assert.ok(edge.location.specifier.startsWith('./'));
      assert.equal(edge.sites.length, 1);
      assert.equal(edge.typeOnly, false);
    }

    // Exactly one two-file cycle: pricing.ts -> tax.ts -> pricing.ts.
    assert.equal(result.cycles.length, 1);
    const [cycle] = result.cycles;
    assert.deepEqual(cycle.nodes, DEMO_FIXTURE_EXPECTED.cycleNodes);
    assert.equal(cycle.length, 2);
    assert.equal(cycle.isSelfLoop, false);
    assertContiguousCycle(cycle.nodes, edgePairs);
    assert.equal(cycle.steps.length, 2);
    assert.equal(cycle.steps[0].from, 'pricing.ts');
    assert.equal(cycle.steps[0].to, 'tax.ts');
    assert.equal(cycle.steps[0].line, 1);
    assert.equal(cycle.steps[1].from, 'tax.ts');
    assert.equal(cycle.steps[1].to, 'pricing.ts');
    assert.equal(cycle.steps[1].line, 1);

    // Selecting pricing.ts: 3 direct, 2 indirect, excludes self and isolated help.ts.
    const impact = computeReverseImpact(result, 'pricing.ts');
    assert.equal(impact.target, 'pricing.ts');
    assert.equal(impact.excludedSelf, true);
    assert.ok(!impact.directPaths.includes('pricing.ts'));
    assert.ok(!impact.indirectPaths.includes('pricing.ts'));
    assert.ok(!impact.directPaths.includes('help.ts'));
    assert.ok(!impact.indirectPaths.includes('help.ts'));

    // Direct and indirect sets are disjoint.
    const directSet = new Set(impact.directPaths);
    for (const p of impact.indirectPaths) {
      assert.ok(!directSet.has(p), `Overlap found between direct and indirect: ${p}`);
    }

    assert.deepEqual(impact.directPaths, DEMO_FIXTURE_EXPECTED.pricingImpact.direct);
    assert.deepEqual(impact.indirectPaths, DEMO_FIXTURE_EXPECTED.pricingImpact.indirect);

    // Shortest explanation paths are written in import direction: [affected, ..., target].
    const appEntry = impact.indirect.find((entry) => entry.path === 'App.tsx');
    assert.ok(appEntry);
    assert.equal(appEntry.distance, 2);
    assert.deepEqual(appEntry.pathInImportDirection, ['App.tsx', 'Cart.tsx', 'pricing.ts']);
    assert.equal(appEntry.steps.length, 2);
    assert.equal(appEntry.steps[0].from, 'App.tsx');
    assert.equal(appEntry.steps[0].to, 'Cart.tsx');
    assert.equal(appEntry.steps[0].line, 2);
    assert.equal(appEntry.steps[1].from, 'Cart.tsx');
    assert.equal(appEntry.steps[1].to, 'pricing.ts');

    const analyticsEntry = impact.indirect.find((entry) => entry.path === 'analytics.ts');
    assert.ok(analyticsEntry);
    assert.equal(analyticsEntry.distance, 2);
    assert.deepEqual(analyticsEntry.pathInImportDirection, [
      'analytics.ts',
      'Checkout.tsx',
      'pricing.ts',
    ]);

    // Isolated help.ts has no affected files.
    const helpImpact = computeReverseImpact(result, 'help.ts');
    assert.deepEqual(helpImpact.directPaths, []);
    assert.deepEqual(helpImpact.indirectPaths, []);
  });

  it('produces deterministic output regardless of input file order', () => {
    const forward = createDemoFixture();
    const reversed = [...forward].reverse();

    const first = analyzeProject(forward);
    const second = analyzeProject(reversed);
    assert.deepEqual(first, second);
  });
});

describe('RepoLens Milestone 2 — graph semantics & edge cases', () => {
  it('traces a linear chain with exact shortest import-direction paths', () => {
    const result = analyzeProject([
      { path: 'd.ts', content: 'export const d = 1;\n' },
      { path: 'c.ts', content: "import { d } from './d';\nexport const c = d + 1;\n" },
      { path: 'b.ts', content: "import { c } from './c';\nexport const b = c + 1;\n" },
      { path: 'a.ts', content: "import { b } from './b';\nexport const a = b + 1;\n" },
    ]);

    assert.equal(result.edges.length, 3);
    assert.equal(result.cycles.length, 0);

    const impact = computeReverseImpact(result, 'd.ts');
    assert.deepEqual(impact.directPaths, ['c.ts']);
    assert.deepEqual(impact.indirectPaths, ['b.ts', 'a.ts']);
    assert.deepEqual(impact.indirect[1].pathInImportDirection, ['a.ts', 'b.ts', 'c.ts', 'd.ts']);
  });

  it('de-duplicates repeated imports between the same pair while retaining all evidence sites', () => {
    const result = analyzeProject([
      {
        path: 'src/consumer.ts',
        content: [
          "import type { Price } from './pricing';",
          "import { formatPrice } from './pricing';",
          "import { roundPrice } from './pricing.js';",
          "export { formatPrice as reexportedFormat } from './pricing';",
          '',
          'export const sample: Price = roundPrice(10);',
          'export const label = formatPrice(sample);',
        ].join('\n'),
      },
      {
        path: 'src/pricing.ts',
        content: [
          "import { label } from './consumer';",
          'export type Price = number;',
          'export const formatPrice = (n: number) => `$${n}`;',
          'export const roundPrice = (n: number) => Math.round(n);',
          'export const debugLabel = () => label;',
        ].join('\n'),
      },
    ]);

    assert.equal(result.edges.length, 2);
    const edge = result.edges.find(
      (item) => item.from === 'src/consumer.ts' && item.to === 'src/pricing.ts',
    );
    assert.ok(edge);
    assert.equal(edge.typeOnly, false, 'Mixed type-only and runtime imports must be non-typeOnly');
    assert.equal(edge.evidence, 'static-import');
    assert.equal(edge.sites.length, 4);
    assert.deepEqual(
      edge.sites.map((s) => ({ line: s.line, kind: s.kind, typeOnly: s.typeOnly })),
      [
        { line: 1, kind: 'static-import', typeOnly: true },
        { line: 2, kind: 'static-import', typeOnly: false },
        { line: 3, kind: 'static-import', typeOnly: false },
        { line: 4, kind: 're-export', typeOnly: false },
      ],
    );

    // Cycle and impact steps must take line/column/specifier and typeOnly from the same site.
    assert.equal(result.cycles.length, 1);
    const cycleStep = result.cycles[0].steps.find(
      (step) => step.from === 'src/consumer.ts' && step.to === 'src/pricing.ts',
    );
    assert.ok(cycleStep);
    assert.equal(cycleStep.line, 1);
    assert.equal(cycleStep.specifier, './pricing');
    assert.equal(cycleStep.typeOnly, true);

    const impact = computeReverseImpact(result, 'src/pricing.ts');
    const consumerImpact = impact.direct.find((entry) => entry.path === 'src/consumer.ts');
    assert.ok(consumerImpact);
    assert.equal(consumerImpact.steps[0].line, 1);
    assert.equal(consumerImpact.steps[0].specifier, './pricing');
    assert.equal(consumerImpact.steps[0].typeOnly, true);
  });

  it('detects a self-loop cycle and excludes the file from its own impact', () => {
    const result = analyzeProject([
      {
        path: 'self.ts',
        content: "import { helper } from './self';\nexport const helper = () => 1;\nexport { helper as h };\n",
      },
      {
        path: 'caller.ts',
        content: "import { helper } from './self';\nexport const run = () => helper();\n",
      },
    ]);

    assert.equal(result.cycles.length, 1);
    assert.deepEqual(result.cycles[0].nodes, ['self.ts', 'self.ts']);
    assert.equal(result.cycles[0].length, 1);
    assert.equal(result.cycles[0].isSelfLoop, true);

    const impact = computeReverseImpact(result, 'self.ts');
    assert.ok(!impact.directPaths.includes('self.ts'));
    assert.ok(!impact.indirectPaths.includes('self.ts'));
    assert.deepEqual(impact.directPaths, ['caller.ts']);
    assert.deepEqual(impact.indirectPaths, []);
  });

  it('detects multi-node cycles as real contiguous directed witnesses without duplicate rotations', () => {
    const result = analyzeProject([
      { path: 'c.ts', content: "import { a } from './a';\nexport const c = () => a;\n" },
      { path: 'a.ts', content: "import { b } from './b';\nexport const a = () => b;\n" },
      { path: 'b.ts', content: "import { c } from './c';\nexport const b = () => c;\n" },
    ]);

    const edgePairs = new Set(result.edges.map((e) => `${e.from}->${e.to}`));
    assert.equal(result.cycles.length, 1);
    assert.deepEqual(result.cycles[0].nodes, ['a.ts', 'b.ts', 'c.ts', 'a.ts']);
    assert.equal(result.cycles[0].length, 3);
    assertContiguousCycle(result.cycles[0].nodes, edgePairs);
  });

  it('handles two equally short paths deterministically without duplicating the affected file', () => {
    const result = analyzeProject([
      {
        path: 'top.ts',
        content: "import { left } from './left';\nimport { right } from './right';\nexport const top = left + right;\n",
      },
      { path: 'right.ts', content: "import { base } from './base';\nexport const right = base;\n" },
      { path: 'left.ts', content: "import { base } from './base';\nexport const left = base;\n" },
      { path: 'base.ts', content: 'export const base = 42;\n' },
    ]);

    const impact = computeReverseImpact(result, 'base.ts');
    assert.deepEqual(impact.directPaths, ['left.ts', 'right.ts']);
    assert.deepEqual(impact.indirectPaths, ['top.ts']);
    assert.equal(impact.indirect.length, 1);
    assert.equal(impact.indirect[0].distance, 2);
    // Reverse BFS processes sorted neighbors, so left.ts precedes right.ts.
    assert.deepEqual(impact.indirect[0].pathInImportDirection, ['top.ts', 'left.ts', 'base.ts']);
  });

  it('reports parse failures for bad syntax without emitting misleading edges', () => {
    const result = analyzeProject([
      {
        path: 'broken.ts',
        content: [
          "import { ok } from './target';",
          'export function oops( { return ;',
        ].join('\n'),
      },
      { path: 'target.ts', content: 'export const ok = true;\n' },
    ]);

    assert.ok(result.parseFailures.length >= 1);
    assert.equal(result.parseFailures[0].path, 'broken.ts');
    assert.ok(result.parseFailures[0].line >= 1);
    assert.ok(result.parseFailures[0].column >= 1);
    assert.equal(result.nodes.find((n) => n.path === 'broken.ts')?.hasParseError, true);
    assert.equal(result.edges.length, 0);
  });

  it('reports a parse failure for a non-string static import specifier and suppresses outgoing edges', () => {
    const result = analyzeProject([
      {
        path: 'broken.ts',
        content: [
          "import { ok } from './target';",
          'import { x } from 42;',
          'export const out = ok;',
          '',
        ].join('\n'),
      },
      { path: 'target.ts', content: 'export const ok = true;\n' },
      {
        path: 'valid.ts',
        content: [
          "import { ok } from './target';",
          'export const copy = ok;',
          '',
        ].join('\n'),
      },
    ]);

    assert.equal(result.parseFailures.length, 1);
    assert.equal(result.parseFailures[0].path, 'broken.ts');
    assert.equal(result.parseFailures[0].code, 1141);
    assert.equal(result.parseFailures[0].line, 2);
    assert.equal(result.parseFailures[0].column, 19);
    assert.match(result.parseFailures[0].message, /string literal/i);
    assert.equal(result.nodes.find((n) => n.path === 'broken.ts')?.hasParseError, true);
    assert.equal(result.nodes.find((n) => n.path === 'valid.ts')?.hasParseError, false);
    assert.deepEqual(
      result.edges.map((edge) => ({ from: edge.from, to: edge.to, line: edge.location.line })),
      [{ from: 'valid.ts', to: 'target.ts', line: 1 }],
    );
  });

  it('reports a parse failure for a non-string re-export specifier and suppresses outgoing edges', () => {
    const result = analyzeProject([
      {
        path: 'broken.ts',
        content: [
          "import { ok } from './target';",
          'export { x } from 42;',
          'export const out = ok;',
          '',
        ].join('\n'),
      },
      { path: 'target.ts', content: 'export const ok = true;\n' },
      {
        path: 'valid.ts',
        content: [
          "import { ok } from './target';",
          'export const copy = ok;',
          '',
        ].join('\n'),
      },
    ]);

    assert.equal(result.parseFailures.length, 1);
    assert.equal(result.parseFailures[0].path, 'broken.ts');
    assert.equal(result.parseFailures[0].code, 1141);
    assert.equal(result.parseFailures[0].line, 2);
    assert.equal(result.parseFailures[0].column, 19);
    assert.match(result.parseFailures[0].message, /string literal/i);
    assert.equal(result.nodes.find((n) => n.path === 'broken.ts')?.hasParseError, true);
    assert.equal(result.nodes.find((n) => n.path === 'valid.ts')?.hasParseError, false);
    assert.deepEqual(
      result.edges.map((edge) => ({ from: edge.from, to: edge.to, line: edge.location.line })),
      [{ from: 'valid.ts', to: 'target.ts', line: 1 }],
    );
  });

  it('reports a parse failure for an import declaration inside a function body and suppresses its edges', () => {
    const result = analyzeProject([
      {
        path: 'broken.ts',
        content: [
          "import { ok } from './target';",
          "function f() { import './target'; }",
          'export const out = ok;',
          '',
        ].join('\n'),
      },
      { path: 'target.ts', content: 'export const ok = true;\n' },
      {
        path: 'valid.ts',
        content: [
          "import { ok } from './target';",
          'export const copy = ok;',
          '',
        ].join('\n'),
      },
    ]);

    assert.equal(result.parseFailures.length, 1);
    assert.equal(result.parseFailures[0].path, 'broken.ts');
    assert.equal(result.parseFailures[0].code, 1232);
    assert.equal(result.parseFailures[0].line, 2);
    assert.equal(result.parseFailures[0].column, 16);
    assert.match(result.parseFailures[0].message, /top level/i);
    assert.equal(result.nodes.find((n) => n.path === 'broken.ts')?.hasParseError, true);
    assert.equal(result.nodes.find((n) => n.path === 'valid.ts')?.hasParseError, false);
    assert.deepEqual(
      result.edges.map((edge) => ({
        from: edge.from,
        to: edge.to,
        line: edge.location.line,
        column: edge.location.column,
        specifier: edge.location.specifier,
        sites: edge.sites,
      })),
      [
        {
          from: 'valid.ts',
          to: 'target.ts',
          line: 1,
          column: 1,
          specifier: './target',
          sites: [
            {
              line: 1,
              column: 1,
              specifier: './target',
              kind: 'static-import',
              typeOnly: false,
            },
          ],
        },
      ],
    );

    const impact = computeReverseImpact(result, 'target.ts');
    assert.ok(!impact.directPaths.includes('broken.ts'));
    assert.ok(!impact.indirectPaths.includes('broken.ts'));
    assert.deepEqual(impact.directPaths, ['valid.ts']);
    assert.deepEqual(impact.indirectPaths, []);
  });

  it('reports a parse failure for a re-export declaration inside a function body and suppresses its edges', () => {
    const result = analyzeProject([
      {
        path: 'broken.ts',
        content: [
          "import { ok } from './target';",
          "function f() { export * from './target'; }",
          'export const out = ok;',
          '',
        ].join('\n'),
      },
      { path: 'target.ts', content: 'export const ok = true;\n' },
      {
        path: 'valid.ts',
        content: [
          "import { ok } from './target';",
          'export const copy = ok;',
          '',
        ].join('\n'),
      },
    ]);

    assert.equal(result.parseFailures.length, 1);
    assert.equal(result.parseFailures[0].path, 'broken.ts');
    assert.equal(result.parseFailures[0].code, 1233);
    assert.equal(result.parseFailures[0].line, 2);
    assert.equal(result.parseFailures[0].column, 16);
    assert.match(result.parseFailures[0].message, /top level/i);
    assert.equal(result.nodes.find((n) => n.path === 'broken.ts')?.hasParseError, true);
    assert.equal(result.nodes.find((n) => n.path === 'valid.ts')?.hasParseError, false);
    assert.deepEqual(
      result.edges.map((edge) => ({
        from: edge.from,
        to: edge.to,
        line: edge.location.line,
        column: edge.location.column,
        specifier: edge.location.specifier,
        sites: edge.sites,
      })),
      [
        {
          from: 'valid.ts',
          to: 'target.ts',
          line: 1,
          column: 1,
          specifier: './target',
          sites: [
            {
              line: 1,
              column: 1,
              specifier: './target',
              kind: 'static-import',
              typeOnly: false,
            },
          ],
        },
      ],
    );

    const impact = computeReverseImpact(result, 'target.ts');
    assert.ok(!impact.directPaths.includes('broken.ts'));
    assert.ok(!impact.indirectPaths.includes('broken.ts'));
    assert.deepEqual(impact.directPaths, ['valid.ts']);
    assert.deepEqual(impact.indirectPaths, []);
  });

  it('reports a parse failure for a default export assignment inside a function body and suppresses its edges', () => {
    const result = analyzeProject([
      {
        path: 'broken.ts',
        content: [
          "import './target';",
          'function f() { export default 1; }',
          'export const out = f;',
          '',
        ].join('\n'),
      },
      { path: 'target.ts', content: 'export const ok = true;\n' },
      {
        path: 'valid.ts',
        content: [
          "import { ok } from './target';",
          'export default ok;',
          '',
        ].join('\n'),
      },
    ]);

    assert.equal(result.parseFailures.length, 1);
    assert.equal(result.parseFailures[0].path, 'broken.ts');
    assert.equal(result.parseFailures[0].code, 1258);
    assert.equal(result.parseFailures[0].line, 2);
    assert.equal(result.parseFailures[0].column, 16);
    assert.match(result.parseFailures[0].message, /top level/i);
    assert.equal(result.nodes.find((n) => n.path === 'broken.ts')?.hasParseError, true);
    assert.equal(result.nodes.find((n) => n.path === 'valid.ts')?.hasParseError, false);
    assert.deepEqual(
      result.edges.map((edge) => ({
        from: edge.from,
        to: edge.to,
        line: edge.location.line,
        column: edge.location.column,
        specifier: edge.location.specifier,
        sites: edge.sites,
      })),
      [
        {
          from: 'valid.ts',
          to: 'target.ts',
          line: 1,
          column: 1,
          specifier: './target',
          sites: [
            {
              line: 1,
              column: 1,
              specifier: './target',
              kind: 'static-import',
              typeOnly: false,
            },
          ],
        },
      ],
    );

    const impact = computeReverseImpact(result, 'target.ts');
    assert.ok(!impact.directPaths.includes('broken.ts'));
    assert.ok(!impact.indirectPaths.includes('broken.ts'));
    assert.deepEqual(impact.directPaths, ['valid.ts']);
    assert.deepEqual(impact.indirectPaths, []);
  });

  it('preserves import and re-export declarations inside top-level ambient module contexts', () => {
    const result = analyzeProject([
      {
        path: 'ambient.ts',
        content: [
          "import { ok } from './target';",
          "declare module 'pkg' {",
          "  import type { Item } from 'other';",
          "  export * from 'other2';",
          '  export const value: Item;',
          '}',
          'export const flag = ok;',
          '',
        ].join('\n'),
      },
      { path: 'target.ts', content: 'export const ok = true;\n' },
    ]);

    assert.equal(result.parseFailures.length, 0);
    assert.equal(result.nodes.find((n) => n.path === 'ambient.ts')?.hasParseError, false);
    assert.deepEqual(
      result.edges.map((edge) => ({ from: edge.from, to: edge.to, line: edge.location.line })),
      [{ from: 'ambient.ts', to: 'target.ts', line: 1 }],
    );
    assert.deepEqual(
      result.externalImports.map((item) => ({
        specifier: item.specifier,
        kind: item.kind,
        typeOnly: item.typeOnly,
      })),
      [
        { specifier: 'other', kind: 'static-import', typeOnly: true },
        { specifier: 'other2', kind: 're-export', typeOnly: false },
      ],
    );
  });

  it('allows a valid local export declaration without a module specifier', () => {
    const result = analyzeProject([
      {
        path: 'local.ts',
        content: [
          "import { ok } from './target';",
          'const x = ok;',
          'export { x };',
          '',
        ].join('\n'),
      },
      { path: 'target.ts', content: 'export const ok = true;\n' },
    ]);

    assert.equal(result.parseFailures.length, 0);
    assert.equal(result.nodes.find((n) => n.path === 'local.ts')?.hasParseError, false);
    assert.deepEqual(
      result.edges.map((edge) => ({
        from: edge.from,
        to: edge.to,
        line: edge.location.line,
        column: edge.location.column,
        specifier: edge.location.specifier,
      })),
      [{ from: 'local.ts', to: 'target.ts', line: 1, column: 1, specifier: './target' }],
    );
  });

  it('separates external packages, unsupported aliases, unresolved imports, and root escapes', () => {
    const result = analyzeProject([
      {
        path: 'index.ts',
        content: [
          "import React from 'react';",
          "import path from 'node:path';",
          "import { Box } from '@scope/ui/box';",
          "import { util } from '@/utils/math';",
          "import { cfg } from '~/config';",
          "import { internal } from '#internal/secret';",
          "import { missing } from './does-not-exist';",
          "import { outside } from '../outside';",
          "import { abs } from '/etc/passwd';",
          'export const vals = [React, path, Box, util, cfg, internal, missing, outside, abs];',
        ].join('\n'),
      },
    ]);

    assert.equal(result.edges.length, 0);
    assert.deepEqual(
      result.externalImports.map((i) => i.specifier),
      ['react', 'node:path', '@scope/ui/box'],
    );
    assert.deepEqual(
      result.aliasImports.map((i) => i.specifier),
      ['@/utils/math', '~/config', '#internal/secret'],
    );
    assert.deepEqual(
      result.unresolvedImports.map((i) => i.specifier),
      ['./does-not-exist'],
    );
    assert.deepEqual(
      result.rootEscapeImports.map((i) => i.specifier),
      ['../outside', '/etc/passwd'],
    );
  });

  it('resolves re-exports and distinguishes type-only edges', () => {
    const result = analyzeProject([
      { path: 'models.ts', content: 'export interface User { id: string; }\nexport const role = "admin";\n' },
      { path: 'typesOnly.ts', content: "export type { User } from './models';\n" },
      { path: 'inlineTypes.ts', content: "import { type User } from './models';\nexport type U = User;\n" },
      { path: 'barrel.ts', content: "export * from './models';\n" },
      { path: 'consumer.ts', content: "import { role } from './barrel';\nexport const r = role;\n" },
    ]);

    const edgeByKey = new Map(result.edges.map((e) => [`${e.from}->${e.to}`, e]));
    assert.equal(edgeByKey.get('typesOnly.ts->models.ts')?.typeOnly, true);
    assert.equal(edgeByKey.get('typesOnly.ts->models.ts')?.evidence, 're-export');
    assert.equal(edgeByKey.get('inlineTypes.ts->models.ts')?.typeOnly, true);
    assert.equal(edgeByKey.get('barrel.ts->models.ts')?.typeOnly, false);
    assert.equal(edgeByKey.get('barrel.ts->models.ts')?.evidence, 're-export');

    const modelsImpact = computeReverseImpact(result, 'models.ts');
    assert.deepEqual(modelsImpact.directPaths, ['barrel.ts', 'inlineTypes.ts', 'typesOnly.ts']);
    assert.deepEqual(modelsImpact.indirectPaths, ['consumer.ts']);
    assert.deepEqual(modelsImpact.indirect[0].pathInImportDirection, [
      'consumer.ts',
      'barrel.ts',
      'models.ts',
    ]);
  });

  it('reports unsupported dynamic import and CommonJS forms with 1-based locations', () => {
    const result = analyzeProject([
      {
        path: 'legacy.ts',
        content: [
          "const dyn = import('./lazy');",
          "const cjs = require('./util');",
          "export const out = { dyn, cjs };",
        ].join('\n'),
      },
      {
        path: 'eq.ts',
        content: "import mod = require('./other');\nexport = mod;\n",
      },
    ]);

    assert.equal(result.edges.length, 0);
    assert.deepEqual(
      result.unsupportedForms.map((f) => ({ from: f.from, kind: f.kind, line: f.line })),
      [
        { from: 'eq.ts', kind: 'import-equals-require', line: 1 },
        { from: 'eq.ts', kind: 'export-assignment', line: 2 },
        { from: 'legacy.ts', kind: 'dynamic-import', line: 1 },
        { from: 'legacy.ts', kind: 'commonjs-require', line: 2 },
      ],
    );
  });

  it('applies documented TS/TSX/JS/JSX and index precedence and reports shadowed candidates', () => {
    const result = analyzeProject([
      {
        path: 'entry.ts',
        content: [
          "import { a } from './both';",
          "import { b } from './folder';",
          "import { c } from './plain';",
          'export const sum = a + b + c;',
        ].join('\n'),
      },
      { path: 'both.ts', content: 'export const a = 1;\n' },
      { path: 'both.js', content: 'export const a = 2;\n' },
      { path: 'folder/index.tsx', content: 'export const b = 3;\n' },
      { path: 'folder/index.js', content: 'export const b = 4;\n' },
      { path: 'plain.jsx', content: 'export const c = 5;\n' },
    ]);

    const targets = new Set(result.edges.map((e) => e.to));
    assert.deepEqual(targets, new Set(['both.ts', 'folder/index.tsx', 'plain.jsx']));
    assert.equal(result.resolutionWarnings.length, 2);
    assert.deepEqual(result.resolutionWarnings[0].shadowedCandidates, ['both.js']);
    assert.deepEqual(result.resolutionWarnings[1].shadowedCandidates, ['folder/index.js']);
  });

  it('flags case-insensitive ambiguous matches when no exact match exists', () => {
    const result = analyzeProject([
      { path: 'entry.ts', content: "import { x } from './helper';\nexport const y = x;\n" },
      { path: 'Helper.ts', content: 'export const x = 1;\n' },
      { path: 'HELPER.ts', content: 'export const x = 2;\n' },
    ]);

    assert.equal(result.edges.length, 0);
    assert.equal(result.ambiguousImports.length, 1);
    assert.deepEqual(result.ambiguousImports[0].candidates, ['HELPER.ts', 'Helper.ts']);
  });

  it('normalizes project paths and rejects root escapes and duplicate inputs', () => {
    assert.equal(normalizeProjectPath('./src\\app.ts'), 'src/app.ts');
    assert.equal(normalizeProjectPath('src/sub/../pricing.ts'), 'src/pricing.ts');

    assert.throws(() => normalizeProjectPath('../secret.ts'), (error) => {
      return error instanceof AnalysisError && error.code === 'ROOT_ESCAPE';
    });
    assert.throws(() => normalizeProjectPath('/etc/passwd'), (error) => {
      return error instanceof AnalysisError && error.code === 'ROOT_ESCAPE';
    });
    assert.throws(
      () =>
        analyzeProject([
          { path: './a.ts', content: 'export const x = 1;' },
          { path: 'a.ts', content: 'export const x = 2;' },
        ]),
      (error) => error instanceof AnalysisError && error.code === 'DUPLICATE_FILE',
    );
  });

  it('enforces graph bounds explicitly', () => {
    assert.throws(
      () =>
        analyzeProject(createDemoFixture(), {
          maxFiles: 3,
        }),
      (error) => error instanceof AnalysisError && error.code === 'LIMIT_EXCEEDED',
    );

    const limitedEdges = analyzeProject(createDemoFixture(), { maxEdges: 2 });
    assert.equal(limitedEdges.truncated, true);
    assert.equal(limitedEdges.edges.length, 2);
    assert.ok(limitedEdges.truncationReasons.length >= 1);

    const full = analyzeProject(createDemoFixture());
    const limitedImpact = computeReverseImpact(full, 'pricing.ts', { maxImpactDepth: 1 });
    assert.equal(limitedImpact.truncated, true);
    assert.deepEqual(limitedImpact.directPaths, ['Cart.tsx', 'Checkout.tsx', 'tax.ts']);
    assert.deepEqual(limitedImpact.indirectPaths, []);
  });

  it('reports reverse-impact truncation accurately for visited, depth, and maxEdges boundaries', () => {
    const chain = analyzeProject([
      { path: 'C.ts', content: 'export const c = 1;\n' },
      { path: 'B.ts', content: "import { c } from './C';\nexport const b = c;\n" },
      { path: 'A.ts', content: "import { b } from './B';\nexport const a = b;\n" },
    ]);

    // A -> B -> C with maxImpactVisited: 1 omits A and must report truncated=true.
    const visitedLimited = computeReverseImpact(chain, 'C.ts', { maxImpactVisited: 1 });
    assert.deepEqual(visitedLimited.directPaths, ['B.ts']);
    assert.deepEqual(visitedLimited.indirectPaths, []);
    assert.equal(visitedLimited.truncated, true);
    assert.match(visitedLimited.truncationReason ?? '', /maxImpactVisited=1/);

    // Reaching exact visited count with no unseen importers left must report truncated=false.
    const visitedExact = computeReverseImpact(chain, 'C.ts', { maxImpactVisited: 2 });
    assert.deepEqual(visitedExact.directPaths, ['B.ts']);
    assert.deepEqual(visitedExact.indirectPaths, ['A.ts']);
    assert.equal(visitedExact.truncated, false);
    assert.equal(visitedExact.truncationReason, undefined);

    // Reaching maxImpactDepth at a leaf with no unseen importers must report truncated=false.
    const depthExact = computeReverseImpact(chain, 'C.ts', { maxImpactDepth: 2 });
    assert.deepEqual(depthExact.directPaths, ['B.ts']);
    assert.deepEqual(depthExact.indirectPaths, ['A.ts']);
    assert.equal(depthExact.truncated, false);
    assert.equal(depthExact.truncationReason, undefined);

    // Reaching maxImpactDepth with an unseen importer (A) must report truncated=true.
    const depthLimited = computeReverseImpact(chain, 'C.ts', { maxImpactDepth: 1 });
    assert.deepEqual(depthLimited.directPaths, ['B.ts']);
    assert.deepEqual(depthLimited.indirectPaths, []);
    assert.equal(depthLimited.truncated, true);
    assert.match(depthLimited.truncationReason ?? '', /maxImpactDepth=1/);

    // Impact computed from an analysis that dropped edges at maxEdges must report truncated=true.
    const droppedEdges = analyzeProject(createDemoFixture(), { maxEdges: 2 });
    assert.equal(droppedEdges.truncated, true);
    const impactFromIncomplete = computeReverseImpact(droppedEdges, 'pricing.ts');
    assert.equal(impactFromIncomplete.truncated, true);
    assert.match(impactFromIncomplete.truncationReason ?? '', /maxEdges=2/);

    // Cycle truncation alone does not drop edges and must not mark a complete impact truncated.
    const cycleOnlyTruncated = analyzeProject(createDemoFixture(), { maxCycleSteps: 1 });
    assert.equal(cycleOnlyTruncated.truncated, true);
    const completeImpact = computeReverseImpact(cycleOnlyTruncated, 'pricing.ts');
    assert.equal(completeImpact.truncated, false);
  });

  it('rejects missing explicit TS extensions via extensionless probing and resolves dot directory indexes', () => {
    const result = analyzeProject([
      {
        path: 'entry.ts',
        content: [
          "import { bad } from './missing.ts';",
          "import { badTsx } from './missing.tsx';",
          "import { dirIndex } from './folder/.';",
          "import { parentIndex } from './sub/nested/..';",
          "import { dotted } from './pricing.config';",
          'export const out = { bad, badTsx, dirIndex, parentIndex, dotted };',
        ].join('\n'),
      },
      { path: 'missing.ts.ts', content: 'export const bad = 1;\n' },
      { path: 'missing.tsx.ts', content: 'export const badTsx = 2;\n' },
      { path: 'folder.ts', content: 'export const dirIndex = "file";\n' },
      { path: 'folder/index.ts', content: 'export const dirIndex = "index";\n' },
      { path: 'sub.ts', content: 'export const parentIndex = "file";\n' },
      { path: 'sub/index.ts', content: 'export const parentIndex = "index";\n' },
      { path: 'pricing.config.ts', content: 'export const dotted = 3;\n' },
    ]);

    assert.deepEqual(
      result.unresolvedImports.map((issue) => issue.specifier),
      ['./missing.ts', './missing.tsx'],
    );
    assert.deepEqual(
      result.edges.map((edge) => edge.to),
      ['folder/index.ts', 'pricing.config.ts', 'sub/index.ts'],
    );
  });

  it('charges rejected neighbors against the global maxCycleSteps budget', () => {
    const sccFiles = [
      { path: 'a.ts', content: "import { e } from './e';\nexport const a = () => e;\n" },
      { path: 'b.ts', content: "import { a } from './a';\nexport const b = () => a;\n" },
      { path: 'c.ts', content: "import { b } from './b';\nexport const c = () => b;\n" },
      { path: 'd.ts', content: "import { c } from './c';\nexport const d = () => c;\n" },
      { path: 'e.ts', content: "import { d } from './d';\nexport const e = () => d;\n" },
    ];

    // 5 accepted steps from start node a.ts + 4 rejected neighbor checks from b..e = 9 total steps.
    const capped = analyzeProject(sccFiles, { maxCycleSteps: 5 });
    assert.equal(capped.truncated, true);
    assert.ok(capped.truncationReasons.some((reason) => reason.includes('maxCycleSteps=5')));

    const uncapped = analyzeProject(sccFiles, { maxCycleSteps: 9 });
    assert.equal(uncapped.truncated, false);
    assert.equal(uncapped.cycles.length, 1);
    assert.deepEqual(uncapped.cycles[0].nodes, ['a.ts', 'e.ts', 'd.ts', 'c.ts', 'b.ts', 'a.ts']);
  });

  it('prunes only the branch exceeding maxCycleLength and still finds later shorter cycles', () => {
    const result = analyzeProject(
      [
        { path: 'a.ts', content: "import { b } from './b';\nexport const a = () => b;\n" },
        { path: 'b.ts', content: "import { c } from './c';\nexport const b = () => c;\n" },
        { path: 'c.ts', content: "import { a } from './a';\nexport const c = () => a;\n" },
        { path: 'x.ts', content: "import { y } from './y';\nexport const x = () => y;\n" },
        { path: 'y.ts', content: "import { x } from './x';\nexport const y = () => x;\n" },
      ],
      { maxCycleLength: 2 },
    );

    assert.equal(result.truncated, true);
    assert.deepEqual(result.truncationReasons, [
      'Cycle search skipped paths longer than maxCycleLength=2.',
    ]);
    assert.equal(result.cycles.length, 1);
    assert.deepEqual(result.cycles[0].nodes, ['x.ts', 'y.ts', 'x.ts']);
    assert.equal(result.cycles[0].length, 2);
  });

  it('records literal TypeScript import types as type-only while preserving dynamic import diagnostics', () => {
    const result = analyzeProject([
      {
        path: 'consumer.ts',
        content: [
          "type Price = import('./pricing').Price;",
          "type Mod = typeof import('./pricing');",
          "type Combo = import('./pricing').Wrap<import('./other').Item>;",
          'type Tpl = import(`./tpl`).Item;',
          "const dyn = import('./lazy');",
          'export type Out = { p: Price; m: Mod; c: Combo; t: Tpl };',
          'export const run = dyn;',
        ].join('\n'),
      },
      {
        path: 'pricing.ts',
        content: 'export type Price = number;\nexport type Wrap<T> = { value: T };\n',
      },
      {
        path: 'other.ts',
        content: 'export type Item = string;\n',
      },
    ]);

    const edgeByKey = new Map(result.edges.map((edge) => [`${edge.from}->${edge.to}`, edge]));
    const pricingEdge = edgeByKey.get('consumer.ts->pricing.ts');
    assert.ok(pricingEdge);
    assert.equal(pricingEdge.typeOnly, true);
    assert.equal(pricingEdge.evidence, 'static-import');
    assert.deepEqual(
      pricingEdge.sites.map((site) => ({
        line: site.line,
        column: site.column,
        specifier: site.specifier,
        typeOnly: site.typeOnly,
      })),
      [
        { line: 1, column: 14, specifier: './pricing', typeOnly: true },
        { line: 2, column: 19, specifier: './pricing', typeOnly: true },
        { line: 3, column: 14, specifier: './pricing', typeOnly: true },
      ],
    );

    const otherEdge = edgeByKey.get('consumer.ts->other.ts');
    assert.ok(otherEdge);
    assert.equal(otherEdge.typeOnly, true);
    assert.equal(otherEdge.location.line, 3);
    assert.equal(otherEdge.location.column, 39);
    assert.equal(otherEdge.location.specifier, './other');

    assert.deepEqual(
      result.unsupportedForms.map((form) => ({ kind: form.kind, line: form.line, column: form.column })),
      [
        { kind: 'dynamic-import', line: 4, column: 12 },
        { kind: 'dynamic-import', line: 5, column: 13 },
      ],
    );

    const pricingImpact = computeReverseImpact(result, 'pricing.ts');
    assert.deepEqual(pricingImpact.directPaths, ['consumer.ts']);
  });

  it('rejects drive prefixes that emerge after normalizing relative paths', () => {
    assert.throws(() => normalizeProjectPath('./C:/app.ts'), (error) => {
      return error instanceof AnalysisError && error.code === 'ROOT_ESCAPE';
    });
    assert.throws(() => normalizeProjectPath('src/../C:/app.ts'), (error) => {
      return error instanceof AnalysisError && error.code === 'ROOT_ESCAPE';
    });
    assert.throws(() => normalizeProjectPath('.\\C:\\app.ts'), (error) => {
      return error instanceof AnalysisError && error.code === 'ROOT_ESCAPE';
    });
    assert.throws(
      () => analyzeProject([{ path: './C:/app.ts', content: 'export const a = 1;\n' }]),
      (error) => error instanceof AnalysisError && error.code === 'ROOT_ESCAPE',
    );

    const result = analyzeProject([
      {
        path: 'entry.ts',
        content: [
          "import { a } from './C:/app.ts';",
          "import { b } from './sub/../C:/app.ts';",
          'export const out = [a, b];',
        ].join('\n'),
      },
      {
        path: 'src/nested.ts',
        content: "import { c } from '../C:/app.ts';\nexport const out = c;\n",
      },
    ]);

    assert.equal(result.edges.length, 0);
    assert.deepEqual(
      result.rootEscapeImports.map((issue) => ({
        from: issue.from,
        category: issue.category,
        specifier: issue.specifier,
        line: issue.line,
      })),
      [
        { from: 'entry.ts', category: 'root-escape', specifier: './C:/app.ts', line: 1 },
        { from: 'entry.ts', category: 'root-escape', specifier: './sub/../C:/app.ts', line: 2 },
        { from: 'src/nested.ts', category: 'root-escape', specifier: '../C:/app.ts', line: 1 },
      ],
    );
  });

  it('preserves raw source spelling of escaped specifiers while resolving decoded targets', () => {
    const escapedPricing = './pric\\u0069ng';
    const escapedParent = './\\u002e\\u002e/secret';

    const result = analyzeProject([
      {
        path: 'entry.ts',
        content: [
          "import { price } from './pric\\u0069ng';",
          "export { tax } from './pric\\u0069ng';",
          "type Price = import('./pric\\u0069ng').Price;",
          "import { secret } from './\\u002e\\u002e/secret';",
          'export type Out = { price: typeof price; p: Price; s: typeof secret };',
        ].join('\n'),
      },
      {
        path: 'pricing.ts',
        content: 'export type Price = number;\nexport const price = 10;\nexport const tax = 1;\n',
      },
    ]);

    assert.equal(result.edges.length, 1);
    const [edge] = result.edges;
    assert.equal(edge.from, 'entry.ts');
    assert.equal(edge.to, 'pricing.ts');
    assert.equal(edge.location.specifier, escapedPricing);
    assert.deepEqual(
      edge.sites.map((site) => ({
        line: site.line,
        kind: site.kind,
        typeOnly: site.typeOnly,
        specifier: site.specifier,
      })),
      [
        { line: 1, kind: 'static-import', typeOnly: false, specifier: escapedPricing },
        { line: 2, kind: 're-export', typeOnly: false, specifier: escapedPricing },
        { line: 3, kind: 'static-import', typeOnly: true, specifier: escapedPricing },
      ],
    );

    const impact = computeReverseImpact(result, 'pricing.ts');
    assert.deepEqual(impact.directPaths, ['entry.ts']);
    assert.equal(impact.direct[0].steps[0].specifier, escapedPricing);

    assert.equal(result.rootEscapeImports.length, 1);
    assert.equal(result.rootEscapeImports[0].specifier, escapedParent);
  });

  it('continues visiting exported expressions inside CommonJS export = assignments', () => {
    const line = "export = (value: import('./pricing').Price) => value;";
    const expectedImportColumn = line.indexOf("import('./pricing')") + 1;

    const result = analyzeProject([
      {
        path: 'exporter.ts',
        content: `${line}\n`,
      },
      {
        path: 'pricing.ts',
        content: 'export type Price = number;\n',
      },
    ]);

    assert.deepEqual(
      result.unsupportedForms.map((form) => ({
        from: form.from,
        kind: form.kind,
        line: form.line,
        column: form.column,
      })),
      [{ from: 'exporter.ts', kind: 'export-assignment', line: 1, column: 1 }],
    );

    assert.equal(result.edges.length, 1);
    const [edge] = result.edges;
    assert.equal(edge.from, 'exporter.ts');
    assert.equal(edge.to, 'pricing.ts');
    assert.equal(edge.evidence, 'static-import');
    assert.equal(edge.typeOnly, true);
    assert.deepEqual(edge.location, {
      line: 1,
      column: expectedImportColumn,
      specifier: './pricing',
    });
    assert.deepEqual(edge.sites, [
      {
        line: 1,
        column: expectedImportColumn,
        specifier: './pricing',
        kind: 'static-import',
        typeOnly: true,
      },
    ]);

    const impact = computeReverseImpact(result, 'pricing.ts');
    assert.deepEqual(impact.directPaths, ['exporter.ts']);
    assert.deepEqual(impact.indirectPaths, []);
    assert.equal(impact.direct[0].steps.length, 1);
    assert.deepEqual(impact.direct[0].steps[0], {
      from: 'exporter.ts',
      to: 'pricing.ts',
      line: 1,
      column: expectedImportColumn,
      specifier: './pricing',
      typeOnly: true,
    });
  });

  it('records the import keyword line and column for multiline typeof import() types', () => {
    const result = analyzeProject([
      {
        path: 'consumer.ts',
        content: [
          'type Mod = typeof',
          "  import('./pricing');",
          'export type Out = Mod;',
        ].join('\n'),
      },
      {
        path: 'pricing.ts',
        content: 'export type Price = number;\n',
      },
    ]);

    assert.equal(result.edges.length, 1);
    const [edge] = result.edges;
    assert.equal(edge.from, 'consumer.ts');
    assert.equal(edge.to, 'pricing.ts');
    assert.equal(edge.typeOnly, true);
    assert.deepEqual(edge.location, {
      line: 2,
      column: 3,
      specifier: './pricing',
    });
    assert.deepEqual(edge.sites, [
      {
        line: 2,
        column: 3,
        specifier: './pricing',
        kind: 'static-import',
        typeOnly: true,
      },
    ]);

    const impact = computeReverseImpact(result, 'pricing.ts');
    assert.deepEqual(impact.directPaths, ['consumer.ts']);
    assert.deepEqual(impact.indirectPaths, []);
    assert.deepEqual(impact.direct[0].steps, [
      {
        from: 'consumer.ts',
        to: 'pricing.ts',
        line: 2,
        column: 3,
        specifier: './pricing',
        typeOnly: true,
      },
    ]);
  });

  it('handles a long flat addition expression iteratively without overflowing the call stack', () => {
    const heavyContent = [
      `export const total = 0${' + 1'.repeat(20_000)};`,
      "import { value } from './target';",
      'export const out = total + value;',
      '',
    ].join('\n');

    assert.ok(Buffer.byteLength(heavyContent, 'utf8') < 1_048_576);

    const result = analyzeProject([
      { path: 'heavy.ts', content: heavyContent },
      { path: 'target.ts', content: 'export const value = 1;\n' },
      {
        path: 'unrelated.ts',
        content: "import { value } from './target';\nexport const copy = value;\n",
      },
    ]);

    assert.equal(result.parseFailures.length, 0);
    assert.deepEqual(
      result.edges.map((edge) => ({
        from: edge.from,
        to: edge.to,
        line: edge.location.line,
        column: edge.location.column,
        specifier: edge.location.specifier,
      })),
      [
        { from: 'heavy.ts', to: 'target.ts', line: 2, column: 1, specifier: './target' },
        { from: 'unrelated.ts', to: 'target.ts', line: 1, column: 1, specifier: './target' },
      ],
    );

    const impact = computeReverseImpact(result, 'target.ts');
    assert.deepEqual(impact.directPaths, ['heavy.ts', 'unrelated.ts']);
  });

  it('isolates parser depth failures at the file boundary so other files still receive results', () => {
    const deepContent = `export const n = ${'('.repeat(5_000)}1${')'.repeat(5_000)};\n`;
    assert.ok(Buffer.byteLength(deepContent, 'utf8') < 1_048_576);

    const result = analyzeProject([
      { path: 'deep.ts', content: deepContent },
      { path: 'target.ts', content: 'export const value = 1;\n' },
      {
        path: 'unrelated.ts',
        content: "import { value } from './target';\nexport const copy = value;\n",
      },
    ]);

    assert.equal(result.parseFailures.length, 1);
    assert.equal(result.parseFailures[0].path, 'deep.ts');
    assert.equal(result.parseFailures[0].code, 0);
    assert.equal(result.parseFailures[0].line, 1);
    assert.equal(result.parseFailures[0].column, 1);
    assert.match(result.parseFailures[0].message, /depth/i);
    assert.equal(result.nodes.find((node) => node.path === 'deep.ts')?.hasParseError, true);
    assert.equal(result.nodes.find((node) => node.path === 'unrelated.ts')?.hasParseError, false);
    assert.deepEqual(
      result.edges.map((edge) => ({ from: edge.from, to: edge.to, line: edge.location.line })),
      [{ from: 'unrelated.ts', to: 'target.ts', line: 1 }],
    );
  });

  it('appends diagnostics iteratively for a diagnostic-heavy file without discarding unrelated edges', () => {
    const diagnosticHeavyContent = '} '.repeat(150_000);
    assert.ok(Buffer.byteLength(diagnosticHeavyContent, 'utf8') < 1_048_576);

    const result = analyzeProject([
      { path: 'noisy.ts', content: diagnosticHeavyContent },
      { path: 'target.ts', content: 'export const value = 1;\n' },
      {
        path: 'unrelated.ts',
        content: "import { value } from './target';\nexport const copy = value;\n",
      },
    ]);

    assert.ok(
      result.parseFailures.length >= 150_000,
      `Expected >= 150000 parse failures, received ${result.parseFailures.length}`,
    );
    assert.equal(result.parseFailures[0].path, 'noisy.ts');
    assert.equal(result.nodes.find((node) => node.path === 'noisy.ts')?.hasParseError, true);
    assert.equal(result.nodes.find((node) => node.path === 'unrelated.ts')?.hasParseError, false);
    assert.deepEqual(
      result.edges.map((edge) => ({ from: edge.from, to: edge.to, line: edge.location.line })),
      [{ from: 'unrelated.ts', to: 'target.ts', line: 1 }],
    );
  });

  it('enumerates a long directed ring iteratively within configured limits without overflowing the stack', () => {
    const ringSize = 15_000;
    const files = Array.from({ length: ringSize }, (_, index) => {
      const name = `node_${String(index).padStart(5, '0')}.ts`;
      const nextName = `node_${String((index + 1) % ringSize).padStart(5, '0')}`;
      return {
        path: name,
        content: `import { v } from './${nextName}';\nexport const out = v;\nexport const v = ${index};\n`,
      };
    });

    const result = analyzeProject(files, {
      maxFiles: ringSize,
      maxCycleLength: ringSize,
      maxCycleSteps: ringSize,
    });

    assert.equal(result.parseFailures.length, 0);
    assert.equal(result.edges.length, ringSize);
    assert.equal(result.cycles.length, 1);

    const edgePairs = new Set(result.edges.map((edge) => `${edge.from}->${edge.to}`));
    const [cycle] = result.cycles;
    assert.equal(cycle.length, ringSize);
    assert.equal(cycle.isSelfLoop, false);
    assert.equal(cycle.nodes.length, ringSize + 1);
    assert.equal(cycle.steps.length, ringSize);
    assertContiguousCycle(cycle.nodes, edgePairs);

    assert.equal(result.truncated, true);
    assert.ok(
      result.truncationReasons.some((reason) => reason.includes(`maxCycleSteps=${ringSize}`)),
    );
  });

  it('reports TypeScript-only syntax errors in JS files without emitting edges from the broken file', () => {
    const result = analyzeProject([
      {
        path: 'broken.js',
        content: ["import './dep';", 'const n: number = 1;', ''].join('\n'),
      },
      { path: 'dep.js', content: 'export const value = 1;\n' },
      {
        path: 'valid.js',
        content: ["import { value } from './dep';", 'export const out = value;', ''].join('\n'),
      },
    ]);

    assert.equal(result.parseFailures.length, 1);
    assert.equal(result.parseFailures[0].path, 'broken.js');
    assert.equal(result.parseFailures[0].line, 2);
    assert.ok(result.parseFailures[0].column >= 1);
    assert.equal(result.nodes.find((node) => node.path === 'broken.js')?.hasParseError, true);
    assert.equal(result.nodes.find((node) => node.path === 'valid.js')?.hasParseError, false);
    assert.deepEqual(
      result.edges.map((edge) => ({ from: edge.from, to: edge.to, line: edge.location.line })),
      [{ from: 'valid.js', to: 'dep.js', line: 1 }],
    );
    assert.deepEqual(computeReverseImpact(result, 'dep.js').directPaths, ['valid.js']);
  });

  it('reports TypeScript-only syntax errors in JSX files without emitting edges from the broken file', () => {
    const result = analyzeProject([
      {
        path: 'broken.jsx',
        content: [
          "import './dep';",
          'const n: number = 1;',
          'export const View = () => <div>{n}</div>;',
          '',
        ].join('\n'),
      },
      { path: 'dep.js', content: 'export const value = 1;\n' },
      {
        path: 'valid.jsx',
        content: [
          "import { value } from './dep';",
          'export const ValidView = () => <span>{value}</span>;',
          '',
        ].join('\n'),
      },
    ]);

    assert.equal(result.parseFailures.length, 1);
    assert.equal(result.parseFailures[0].path, 'broken.jsx');
    assert.equal(result.parseFailures[0].line, 2);
    assert.ok(result.parseFailures[0].column >= 1);
    assert.equal(result.nodes.find((node) => node.path === 'broken.jsx')?.hasParseError, true);
    assert.equal(result.nodes.find((node) => node.path === 'valid.jsx')?.hasParseError, false);
    assert.deepEqual(
      result.edges.map((edge) => ({ from: edge.from, to: edge.to, line: edge.location.line })),
      [{ from: 'valid.jsx', to: 'dep.js', line: 1 }],
    );
    assert.deepEqual(computeReverseImpact(result, 'dep.js').directPaths, ['valid.jsx']);
  });

  it('classifies an empty static import specifier as unresolved instead of external', () => {
    const result = analyzeProject([
      { path: 'entry.ts', content: "import '';\n" },
    ]);

    assert.equal(result.parseFailures.length, 0);
    assert.equal(result.edges.length, 0);
    assert.equal(result.externalImports.length, 0);
    assert.equal(result.unresolvedImports.length, 1);
    assert.equal(result.unresolvedImports[0].from, 'entry.ts');
    assert.equal(result.unresolvedImports[0].category, 'unresolved');
    assert.equal(result.unresolvedImports[0].specifier, '');
    assert.equal(result.unresolvedImports[0].line, 1);
    assert.equal(result.unresolvedImports[0].column, 1);
    assert.equal(result.unresolvedImports[0].kind, 'static-import');
    assert.equal(result.unresolvedImports[0].typeOnly, false);
  });

  it('classifies an empty re-export specifier as unresolved instead of external', () => {
    const result = analyzeProject([
      { path: 'barrel.ts', content: "export * from '';\n" },
    ]);

    assert.equal(result.parseFailures.length, 0);
    assert.equal(result.edges.length, 0);
    assert.equal(result.externalImports.length, 0);
    assert.equal(result.unresolvedImports.length, 1);
    assert.equal(result.unresolvedImports[0].from, 'barrel.ts');
    assert.equal(result.unresolvedImports[0].category, 'unresolved');
    assert.equal(result.unresolvedImports[0].specifier, '');
    assert.equal(result.unresolvedImports[0].line, 1);
    assert.equal(result.unresolvedImports[0].column, 1);
    assert.equal(result.unresolvedImports[0].kind, 're-export');
    assert.equal(result.unresolvedImports[0].typeOnly, false);
  });

  it('reports unsupported URL schemes distinctly for imports and re-exports without affecting external counts', () => {
    const result = analyzeProject([
      {
        path: 'entry.ts',
        content: [
          "import React from 'react';",
          "import fs from 'node:fs';",
          "import { remote } from 'https://example.org/mod.js';",
          "import { local } from 'file:///tmp/mod.js';",
          "export { remoteReexport } from 'https://example.org/mod.js';",
          "export type { LocalType } from 'file:///tmp/mod.js';",
          'export const out = { React, fs, remote, local };',
        ].join('\n'),
      },
    ]);

    assert.equal(result.parseFailures.length, 0);
    assert.equal(result.edges.length, 0);

    // Controls remain external and the package count is unchanged by URL schemes.
    assert.equal(result.stats.externalCount, 2);
    assert.deepEqual(
      result.externalImports.map((item) => ({
        specifier: item.specifier,
        line: item.line,
        kind: item.kind,
      })),
      [
        { specifier: 'react', line: 1, kind: 'static-import' },
        { specifier: 'node:fs', line: 2, kind: 'static-import' },
      ],
    );

    assert.equal(result.stats.unsupportedSchemeCount, 4);
    assert.deepEqual(
      result.unsupportedSchemeImports.map((item) => ({
        from: item.from,
        category: item.category,
        specifier: item.specifier,
        line: item.line,
        column: item.column,
        kind: item.kind,
        typeOnly: item.typeOnly,
      })),
      [
        {
          from: 'entry.ts',
          category: 'unsupported-scheme',
          specifier: 'https://example.org/mod.js',
          line: 3,
          column: 1,
          kind: 'static-import',
          typeOnly: false,
        },
        {
          from: 'entry.ts',
          category: 'unsupported-scheme',
          specifier: 'file:///tmp/mod.js',
          line: 4,
          column: 1,
          kind: 'static-import',
          typeOnly: false,
        },
        {
          from: 'entry.ts',
          category: 'unsupported-scheme',
          specifier: 'https://example.org/mod.js',
          line: 5,
          column: 1,
          kind: 're-export',
          typeOnly: false,
        },
        {
          from: 'entry.ts',
          category: 'unsupported-scheme',
          specifier: 'file:///tmp/mod.js',
          line: 6,
          column: 1,
          kind: 're-export',
          typeOnly: true,
        },
      ],
    );
  });

  it('bounds snippets for nested require calls while preserving locations and independent static imports', () => {
    const depth = 25;
    const prefix = 'export const out = ';
    const nestedCall = `${'require('.repeat(depth)}'./leaf'${')'.repeat(depth)};`;
    const paddedLine = `export const spaced = require(${' '.repeat(200)}'./spaced');`;

    const result = analyzeProject([
      {
        path: 'nested.ts',
        content: [
          "import { value } from './target';",
          `${prefix}${nestedCall}`,
          paddedLine,
          'export const combined = value;',
        ].join('\n'),
      },
      { path: 'target.ts', content: 'export const value = 1;\n' },
    ]);

    assert.equal(result.parseFailures.length, 0);
    assert.deepEqual(
      result.edges.map((edge) => ({
        from: edge.from,
        to: edge.to,
        line: edge.location.line,
        column: edge.location.column,
        specifier: edge.location.specifier,
      })),
      [{ from: 'nested.ts', to: 'target.ts', line: 1, column: 1, specifier: './target' }],
    );

    const nestedForms = result.unsupportedForms.filter((form) => form.line === 2);
    assert.equal(nestedForms.length, depth);
    nestedForms.forEach((form, index) => {
      assert.equal(form.from, 'nested.ts');
      assert.equal(form.kind, 'commonjs-require');
      assert.equal(form.line, 2);
      assert.equal(form.column, prefix.length + 1 + index * 'require('.length);
      assert.ok(
        form.text.length <= 80,
        `Snippet exceeded 80 chars at depth ${index}: len=${form.text.length}`,
      );
    });
    assert.ok(nestedForms[0].text.endsWith('…'));
    assert.equal(nestedForms[nestedForms.length - 1].text, "require('./leaf')");

    const spacedForm = result.unsupportedForms.find((form) => form.line === 3);
    assert.ok(spacedForm);
    assert.equal(spacedForm.kind, 'commonjs-require');
    assert.equal(spacedForm.column, 'export const spaced = '.length + 1);
    assert.ok(spacedForm.text.length <= 80);
    assert.ok(spacedForm.text.endsWith('…'));
    assert.equal(spacedForm.text, 'require(…');
  });

  it('rejects nested export declarations and export modifiers while preserving valid controls', () => {
    const invalidCases: ReadonlyArray<{
      label: string;
      content: string;
      expectedCode: number;
      expectedLine: number;
      expectedColumn: number;
    }> = [
      {
        label: 'nested export const',
        content: ["import './target';", 'function f() {', '  export const value = 1;', '}'].join('\n'),
        expectedCode: 1184,
        expectedLine: 3,
        expectedColumn: 3,
      },
      {
        label: 'nested export let',
        content: ["import './target';", 'function f() {', '  export let value = 1;', '}'].join('\n'),
        expectedCode: 1184,
        expectedLine: 3,
        expectedColumn: 3,
      },
      {
        label: 'nested export var',
        content: ["import './target';", 'function f() {', '  export var value = 1;', '}'].join('\n'),
        expectedCode: 1184,
        expectedLine: 3,
        expectedColumn: 3,
      },
      {
        label: 'nested export function',
        content: ["import './target';", 'function f() {', '  export function inner() {}', '}'].join('\n'),
        expectedCode: 1184,
        expectedLine: 3,
        expectedColumn: 3,
      },
      {
        label: 'nested export default function',
        content: [
          "import './target';",
          'function f() {',
          '  export default function inner() {}',
          '}',
        ].join('\n'),
        expectedCode: 1258,
        expectedLine: 3,
        expectedColumn: 3,
      },
      {
        label: 'nested export class',
        content: ["import './target';", 'function f() {', '  export class Inner {}', '}'].join('\n'),
        expectedCode: 1184,
        expectedLine: 3,
        expectedColumn: 3,
      },
      {
        label: 'nested export default class',
        content: [
          "import './target';",
          'function f() {',
          '  export default class Inner {}',
          '}',
        ].join('\n'),
        expectedCode: 1258,
        expectedLine: 3,
        expectedColumn: 3,
      },
      {
        label: 'nested export =',
        content: ["import './target';", 'function f() {', '  export = 1;', '}'].join('\n'),
        expectedCode: 1231,
        expectedLine: 3,
        expectedColumn: 3,
      },
      {
        label: 'nested static re-export inside block',
        content: ["import './target';", 'if (true) {', "  export { ok } from './target';", '}'].join('\n'),
        expectedCode: 1233,
        expectedLine: 3,
        expectedColumn: 3,
      },
      {
        label: 'export default function inside non-ambient namespace',
        content: [
          "import './target';",
          'namespace InvalidNs {',
          '  export default function inner() {}',
          '}',
        ].join('\n'),
        expectedCode: 1258,
        expectedLine: 3,
        expectedColumn: 3,
      },
      {
        label: 'namespace inside function exporting member',
        content: [
          "import './target';",
          'function f() {',
          '  namespace Inner {',
          '    export const value = 1;',
          '  }',
          '}',
        ].join('\n'),
        expectedCode: 1184,
        expectedLine: 4,
        expectedColumn: 5,
      },
    ];

    for (const testCase of invalidCases) {
      const result = analyzeProject([
        { path: 'broken.ts', content: testCase.content },
        { path: 'target.ts', content: 'export const ok = true;\n' },
        {
          path: 'valid.ts',
          content: ["import { ok } from './target';", 'export const copy = ok;\n'].join('\n'),
        },
        {
          path: 'incoming.ts',
          content: ["import './broken';", 'export const flag = true;\n'].join('\n'),
        },
      ]);

      assert.equal(
        result.parseFailures.length,
        1,
        `${testCase.label}: expected 1 parse failure`,
      );
      assert.equal(result.parseFailures[0].path, 'broken.ts', testCase.label);
      assert.equal(result.parseFailures[0].code, testCase.expectedCode, testCase.label);
      assert.equal(result.parseFailures[0].line, testCase.expectedLine, testCase.label);
      assert.equal(result.parseFailures[0].column, testCase.expectedColumn, testCase.label);
      assert.equal(result.nodes.find((n) => n.path === 'broken.ts')?.hasParseError, true, testCase.label);
      assert.equal(result.nodes.find((n) => n.path === 'valid.ts')?.hasParseError, false, testCase.label);

      // Outgoing edge from broken.ts -> target.ts is suppressed; incoming.ts -> broken.ts and valid.ts -> target.ts survive.
      assert.deepEqual(
        result.edges.map((e) => ({ from: e.from, to: e.to, line: e.location.line })),
        [
          { from: 'incoming.ts', to: 'broken.ts', line: 1 },
          { from: 'valid.ts', to: 'target.ts', line: 1 },
        ],
        testCase.label,
      );

      const targetImpact = computeReverseImpact(result, 'target.ts');
      assert.deepEqual(targetImpact.directPaths, ['valid.ts'], testCase.label);
      assert.deepEqual(targetImpact.indirectPaths, [], testCase.label);

      const brokenImpact = computeReverseImpact(result, 'broken.ts');
      assert.deepEqual(brokenImpact.directPaths, ['incoming.ts'], testCase.label);
    }

    const validControls: ReadonlyArray<{ label: string; content: string }> = [
      {
        label: 'top-level named exports',
        content: [
          "import { ok } from './target';",
          'export const a = ok;',
          'export function fn() { return ok; }',
          'export class Box { value = ok; }',
        ].join('\n'),
      },
      {
        label: 'top-level default function export',
        content: [
          "import { ok } from './target';",
          'export default function run() { return ok; }',
        ].join('\n'),
      },
      {
        label: 'top-level default class export',
        content: [
          "import { ok } from './target';",
          'export default class Service { value = ok; }',
        ].join('\n'),
      },
      {
        label: 'legal TypeScript namespace and dotted namespace members',
        content: [
          "import { ok } from './target';",
          'export namespace App {',
          '  export const flag = ok;',
          '  export namespace Nested {',
          '    export function read() { return flag; }',
          '  }',
          '}',
          'namespace Dotted.Sub {',
          '  export const item = 1;',
          '}',
          'export const extra = Dotted.Sub.item;',
        ].join('\n'),
      },
      {
        label: 'top-level ambient module declaration',
        content: [
          "import { ok } from './target';",
          "declare module 'virtual-pkg' {",
          '  export const token: string;',
          '  export default function init(): boolean;',
          '}',
          'export const ready = ok;',
        ].join('\n'),
      },
    ];

    for (const control of validControls) {
      const result = analyzeProject([
        { path: 'valid.ts', content: control.content },
        { path: 'target.ts', content: 'export const ok = true;\n' },
      ]);

      assert.equal(result.parseFailures.length, 0, `${control.label}: unexpected parse failure`);
      assert.equal(result.nodes.find((n) => n.path === 'valid.ts')?.hasParseError, false, control.label);
      assert.deepEqual(
        result.edges.map((e) => ({ from: e.from, to: e.to, line: e.location.line })),
        [{ from: 'valid.ts', to: 'target.ts', line: 1 }],
        control.label,
      );
      assert.deepEqual(computeReverseImpact(result, 'target.ts').directPaths, ['valid.ts'], control.label);
    }
  });

  it('produces JSON-serializable analysis and impact results with no AST leaks', () => {
    const analysis = analyzeProject(createDemoFixture());
    const impact = computeReverseImpact(analysis, 'pricing.ts');

    const roundTrippedAnalysis = JSON.parse(JSON.stringify(analysis));
    const roundTrippedImpact = JSON.parse(JSON.stringify(impact));

    assert.deepEqual(roundTrippedAnalysis, analysis);
    assert.deepEqual(roundTrippedImpact, impact);
  });
});
