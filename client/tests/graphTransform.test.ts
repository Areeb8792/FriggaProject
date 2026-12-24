import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { analyzeProject, computeReverseImpact, createDemoFixture } from '../../analysis/index.js';
import { buildFileTree } from '../src/utils/fileTree.js';
import {
  buildDependencyGraph,
  buildImpactAtlasGraph,
  type PositionedGraphNode,
} from '../src/utils/graphTransform.js';
import { validateGitHubRepositoryInput } from '../src/utils/repoValidation.js';

function boxesOverlap(a: PositionedGraphNode, b: PositionedGraphNode): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

describe('Frontend utilities — graph transform, file tree & repo validation', () => {
  it('lays out the 7-file demo deterministically and highlights impact paths and cycles', () => {
    const analysis = analyzeProject(createDemoFixture());
    const impact = computeReverseImpact(analysis, 'pricing.ts');

    const first = buildDependencyGraph({
      analysis,
      selectedFile: 'pricing.ts',
      filterMode: 'all',
      impact,
      highlightedImpactFile: 'App.tsx',
      selectedCycleIndex: null,
    });
    const second = buildDependencyGraph({
      analysis,
      selectedFile: 'pricing.ts',
      filterMode: 'all',
      impact,
      highlightedImpactFile: 'App.tsx',
      selectedCycleIndex: null,
    });

    assert.deepEqual(first, second);
    assert.equal(first.summary.totalNodes, 7);
    assert.equal(first.summary.totalEdges, 7);
    assert.equal(first.summary.isSubsetFiltered, false);

    // Selected App.tsx -> Cart.tsx -> pricing.ts impact path edges should be highlighted.
    const highlightedEdges = first.edges
      .filter((edge) => edge.highlight === 'impact-path')
      .map((edge) => edge.id);
    assert.deepEqual(highlightedEdges, ['App.tsx->Cart.tsx', 'Cart.tsx->pricing.ts']);

    // Filter mode 'cycles' restricts cleanly and reports subset transparency.
    const cycleFiltered = buildDependencyGraph({
      analysis,
      selectedFile: 'pricing.ts',
      filterMode: 'cycles',
      impact,
      highlightedImpactFile: null,
      selectedCycleIndex: 0,
    });
    assert.equal(cycleFiltered.summary.isSubsetFiltered, true);
    assert.deepEqual(
      cycleFiltered.nodes.map((node) => node.id),
      ['pricing.ts', 'tax.ts'],
    );
    assert.deepEqual(
      cycleFiltered.edges.map((edge) => edge.id),
      ['pricing.ts->tax.ts', 'tax.ts->pricing.ts'],
    );
    assert.ok(cycleFiltered.edges.every((edge) => edge.highlight === 'cycle'));
  });

  it('builds concentric Impact Atlas rings on the 7-file demo without overlaps or reversed edges', () => {
    const analysis = analyzeProject(createDemoFixture());
    const impact = computeReverseImpact(analysis, 'pricing.ts');

    const atlasA = buildImpactAtlasGraph({
      analysis,
      selectedFile: 'pricing.ts',
      filterMode: 'all',
      impact,
      highlightedImpactFile: null,
      selectedCycleIndex: null,
    });
    const atlasB = buildImpactAtlasGraph({
      analysis,
      selectedFile: 'pricing.ts',
      filterMode: 'all',
      impact,
      highlightedImpactFile: null,
      selectedCycleIndex: null,
    });

    assert.deepEqual(atlasA, atlasB);
    assert.equal(atlasA.layoutMode, 'atlas');
    assert.equal(atlasA.rings.length, 2);
    assert.equal(atlasA.rings[0]?.label, '1 HOP');
    assert.equal(atlasA.rings[0]?.count, 3);
    assert.equal(atlasA.rings[1]?.label, '2 HOPS');
    assert.equal(atlasA.rings[1]?.count, 2);
    assert.ok(atlasA.rings[1]!.radius > atlasA.rings[0]!.radius);

    const byId = new Map(atlasA.nodes.map((node) => [node.id, node]));
    const pricing = byId.get('pricing.ts')!;
    const tax = byId.get('tax.ts')!;
    const cart = byId.get('Cart.tsx')!;
    const checkout = byId.get('Checkout.tsx')!;
    const app = byId.get('App.tsx')!;
    const analytics = byId.get('analytics.ts')!;
    const help = byId.get('help.ts')!;

    // Center node sits at exact origin.
    assert.equal(pricing.role, 'selected');
    assert.equal(pricing.hopDistance, 0);
    assert.equal(pricing.x + pricing.width / 2, 0);
    assert.equal(pricing.y + pricing.height / 2, 0);

    // Dual semantic classification preserved: tax.ts is simultaneously 1-hop direct importer & cycle participant.
    assert.equal(tax.isDirectImporter, true);
    assert.equal(tax.inCycle, true);
    assert.equal(tax.hopDistance, 1);

    // Ring radii match reverse-BFS hop distance.
    for (const directNode of [cart, checkout, tax]) {
      const dist = Math.hypot(
        directNode.x + directNode.width / 2,
        directNode.y + directNode.height / 2,
      );
      assert.ok(Math.abs(dist - atlasA.rings[0]!.radius) <= 2);
    }
    for (const indirectNode of [app, analytics]) {
      const dist = Math.hypot(
        indirectNode.x + indirectNode.width / 2,
        indirectNode.y + indirectNode.height / 2,
      );
      assert.ok(Math.abs(dist - atlasA.rings[1]!.radius) <= 2);
    }

    // Isolated help.ts sits in separate bay below rings.
    assert.equal(help.hopDistance, null);
    assert.equal(help.isIsolated, true);
    assert.ok(atlasA.isolatedBayBounds);
    assert.ok(help.y >= atlasA.rings[1]!.radius);

    // Actual importer -> imported edge directions preserved.
    const edgeIds = atlasA.edges.map((e) => `${e.from}->${e.to}`);
    assert.ok(edgeIds.includes('Cart.tsx->pricing.ts'));
    assert.ok(edgeIds.includes('pricing.ts->tax.ts'));
    assert.ok(edgeIds.includes('tax.ts->pricing.ts'));

    // Zero pairwise rectangle overlaps.
    for (let i = 0; i < atlasA.nodes.length; i += 1) {
      for (let j = i + 1; j < atlasA.nodes.length; j += 1) {
        assert.equal(
          boxesOverlap(atlasA.nodes[i]!, atlasA.nodes[j]!),
          false,
          `Overlap between ${atlasA.nodes[i]!.id} and ${atlasA.nodes[j]!.id}`,
        );
      }
    }
  });

  it('supports isolated targets, depth > 2 chains, empty graphs, and dense 16-importer rings without overlaps', () => {
    // 1. Empty graph in atlas mode
    const emptyAtlas = buildImpactAtlasGraph({
      analysis: analyzeProject([]),
      selectedFile: null,
      filterMode: 'all',
      impact: null,
      highlightedImpactFile: null,
      selectedCycleIndex: null,
    });
    assert.equal(emptyAtlas.nodes.length, 0);
    assert.equal(emptyAtlas.rings.length, 0);
    assert.equal(emptyAtlas.centerPos, null);

    // 2. Isolated file selected in demo -> 0 concentric rings, other nodes neatly staged below
    const demo = analyzeProject(createDemoFixture());
    const helpImpact = computeReverseImpact(demo, 'help.ts');
    const helpAtlas = buildImpactAtlasGraph({
      analysis: demo,
      selectedFile: 'help.ts',
      filterMode: 'all',
      impact: helpImpact,
      highlightedImpactFile: null,
      selectedCycleIndex: null,
    });
    assert.equal(helpAtlas.rings.length, 0);
    assert.equal(helpAtlas.isolatedBayBounds?.count, 6);

    // 3. Depth > 2 linear chain: leaf.ts <- step1.ts <- step2.ts <- step3.ts
    const chain = analyzeProject([
      { path: 'leaf.ts', content: 'export const x = 1;\n' },
      { path: 'step1.ts', content: "import { x } from './leaf'; export const a = x;\n" },
      { path: 'step2.ts', content: "import { a } from './step1'; export const b = a;\n" },
      { path: 'step3.ts', content: "import { b } from './step2'; export const c = b;\n" },
    ]);
    const chainImpact = computeReverseImpact(chain, 'leaf.ts');
    const chainAtlas = buildImpactAtlasGraph({
      analysis: chain,
      selectedFile: 'leaf.ts',
      filterMode: 'all',
      impact: chainImpact,
      highlightedImpactFile: null,
      selectedCycleIndex: null,
    });
    assert.deepEqual(
      chainAtlas.rings.map((r) => r.label),
      ['1 HOP', '2 HOPS', '3 HOPS'],
    );

    // 4. Dense 16-importer fan-out ring expands dynamically with zero overlapping cards
    const fanFiles = [
      { path: 'core.ts', content: 'export const v = 1;\n' },
      ...Array.from({ length: 16 }, (_, idx) => ({
        path: `mod${String(idx).padStart(2, '0')}.ts`,
        content: "import { v } from './core'; export const m = v;\n",
      })),
    ];
    const fanAnalysis = analyzeProject(fanFiles);
    const fanImpact = computeReverseImpact(fanAnalysis, 'core.ts');
    const fanAtlas = buildImpactAtlasGraph({
      analysis: fanAnalysis,
      selectedFile: 'core.ts',
      filterMode: 'all',
      impact: fanImpact,
      highlightedImpactFile: null,
      selectedCycleIndex: null,
    });
    assert.equal(fanAtlas.rings.length, 1);
    assert.equal(fanAtlas.rings[0]?.count, 16);
    assert.ok(fanAtlas.rings[0]!.radius > 400);
    for (let i = 0; i < fanAtlas.nodes.length; i += 1) {
      for (let j = i + 1; j < fanAtlas.nodes.length; j += 1) {
        assert.equal(boxesOverlap(fanAtlas.nodes[i]!, fanAtlas.nodes[j]!), false);
      }
    }
  });

  it('builds deterministic hierarchical file trees keyed by full path and supports filtering', () => {
    const nodes = [
      { path: 'src/a/index.ts', language: 'typescript' as const, hasParseError: false },
      { path: 'src/b/index.ts', language: 'typescript' as const, hasParseError: true },
      { path: 'README.ts', language: 'typescript' as const, hasParseError: false },
    ];
    const full = buildFileTree(nodes, new Set(['src/a/index.ts']));
    assert.equal(full.matchedFileCount, 3);
    assert.equal(full.items[0]?.kind, 'folder');
    assert.equal(full.items[1]?.kind, 'file');

    const filtered = buildFileTree(nodes, new Set(['src/a/index.ts']), 'b/index');
    assert.equal(filtered.matchedFileCount, 1);
    assert.equal(filtered.items.length, 1);
    assert.equal(filtered.items[0]?.id, 'src');
  });

  it('validates supported GitHub repository inputs and rejects malformed URLs', () => {
    assert.deepEqual(validateGitHubRepositoryInput('https://github.com/Areeb8792/Alg-eCom.git/'), {
      valid: true,
      normalizedLabel: 'Areeb8792/Alg-eCom',
    });
    assert.deepEqual(validateGitHubRepositoryInput('Areeb8792/Alg-eCom'), {
      valid: true,
      normalizedLabel: 'Areeb8792/Alg-eCom',
    });

    assert.equal(validateGitHubRepositoryInput('http://github.com/owner/repo').valid, false);
    assert.equal(validateGitHubRepositoryInput('https://gitlab.com/owner/repo').valid, false);
    assert.equal(validateGitHubRepositoryInput('   ').valid, false);
  });

  it('handles empty analysis results, neighborhood focus, and impact subgraph filtering cleanly', () => {
    const empty = analyzeProject([]);
    const emptyGraph = buildDependencyGraph({
      analysis: empty,
      selectedFile: null,
      filterMode: 'all',
      impact: null,
      highlightedImpactFile: null,
      selectedCycleIndex: null,
    });
    assert.equal(emptyGraph.nodes.length, 0);
    assert.equal(emptyGraph.edges.length, 0);

    const demo = analyzeProject(createDemoFixture());
    const impact = computeReverseImpact(demo, 'pricing.ts');

    const neighborhood = buildDependencyGraph({
      analysis: demo,
      selectedFile: 'pricing.ts',
      filterMode: 'neighborhood',
      impact,
      highlightedImpactFile: null,
      selectedCycleIndex: null,
    });
    assert.equal(neighborhood.summary.isSubsetFiltered, true);
    assert.deepEqual(
      neighborhood.nodes.map((n) => n.id),
      ['Cart.tsx', 'Checkout.tsx', 'pricing.ts', 'tax.ts'],
    );

    const impactOnly = buildDependencyGraph({
      analysis: demo,
      selectedFile: 'pricing.ts',
      filterMode: 'impact',
      impact,
      highlightedImpactFile: null,
      selectedCycleIndex: null,
    });
    assert.equal(impactOnly.nodes.length, 6);
    assert.equal(impactOnly.nodes.some((n) => n.id === 'help.ts'), false);
  });
});
