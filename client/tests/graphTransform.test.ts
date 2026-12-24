import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { analyzeProject, computeReverseImpact, createDemoFixture } from '../../analysis/index.js';
import { buildFileTree } from '../src/utils/fileTree.js';
import { buildDependencyGraph } from '../src/utils/graphTransform.js';
import { validateGitHubRepositoryInput } from '../src/utils/repoValidation.js';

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

    // Neighborhood of pricing.ts keeps pricing.ts + Checkout.tsx + Cart.tsx + tax.ts (4 of 7).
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

    // Reverse-impact subgraph keeps pricing.ts + all 5 direct/indirect importers, excluding help.ts.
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
