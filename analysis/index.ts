import type {
  AnalysisLimits,
  AnalysisResult,
  AnalyzedFileNode,
  ImportEvidence,
  ReferenceIssue,
  ResolutionWarning,
  SourceFileInput,
  StaticDependencyEdge,
} from '../shared/types.js';
import { AnalysisError, DEFAULT_ANALYSIS_LIMITS, resolveAnalysisLimits } from './errors.js';
import { DEMO_FIXTURE_EXPECTED, createDemoFixture } from './fixtures.js';
import { computeReverseImpact, detectDirectedCycles } from './graph.js';
import { parseSourceFile } from './parser.js';
import { classifyFileLanguage, compareLex, normalizeProjectPath } from './paths.js';
import { EXTENSION_PRECEDENCE, INDEX_PRECEDENCE, buildModuleIndex, resolveSpecifier } from './resolver.js';

function compareEvidence(a: ImportEvidence, b: ImportEvidence): number {
  if (a.line !== b.line) return a.line - b.line;
  if (a.column !== b.column) return a.column - b.column;
  const specCmp = compareLex(a.specifier, b.specifier);
  if (specCmp !== 0) return specCmp;
  const kindCmp = compareLex(a.kind, b.kind);
  if (kindCmp !== 0) return kindCmp;
  return Number(a.typeOnly) - Number(b.typeOnly);
}

function compareIssue(a: ReferenceIssue, b: ReferenceIssue): number {
  const fromCmp = compareLex(a.from, b.from);
  if (fromCmp !== 0) return fromCmp;
  if (a.line !== b.line) return a.line - b.line;
  if (a.column !== b.column) return a.column - b.column;
  return compareLex(a.specifier, b.specifier);
}

/**
 * Pure static dependency analyzer for JS/TS/JSX/TSX source files.
 * Never executes analyzed repository code.
 */
export function analyzeProject(
  files: readonly SourceFileInput[],
  limitOverrides?: Partial<AnalysisLimits>,
): AnalysisResult {
  const limits = resolveAnalysisLimits(limitOverrides);

  if (files.length > limits.maxFiles) {
    throw new AnalysisError(
      'LIMIT_EXCEEDED',
      `Input contains ${files.length} files, exceeding maxFiles=${limits.maxFiles}.`,
    );
  }

  const normalizedFiles: Array<{
    path: string;
    content: string;
    language: AnalyzedFileNode['language'];
    supported: boolean;
  }> = [];
  const seenPaths = new Set<string>();

  for (const file of files) {
    const normalizedPath = normalizeProjectPath(file.path);
    if (seenPaths.has(normalizedPath)) {
      throw new AnalysisError(
        'DUPLICATE_FILE',
        `Duplicate normalized file path in input: "${normalizedPath}".`,
      );
    }
    const byteLength = Buffer.byteLength(file.content, 'utf8');
    if (byteLength > limits.maxFileBytes) {
      throw new AnalysisError(
        'LIMIT_EXCEEDED',
        `File "${normalizedPath}" is ${byteLength} bytes, exceeding maxFileBytes=${limits.maxFileBytes}.`,
      );
    }
    seenPaths.add(normalizedPath);

    const { language, supported } = classifyFileLanguage(normalizedPath);
    normalizedFiles.push({
      path: normalizedPath,
      content: file.content,
      language,
      supported,
    });
  }

  normalizedFiles.sort((a, b) => compareLex(a.path, b.path));

  const moduleIndex = buildModuleIndex(normalizedFiles.map((file) => file.path));

  const nodes: AnalyzedFileNode[] = [];
  const edgeMap = new Map<string, { from: string; to: string; sites: ImportEvidence[] }>();
  const externalImports: ReferenceIssue[] = [];
  const unsupportedSchemeImports: ReferenceIssue[] = [];
  const unresolvedImports: ReferenceIssue[] = [];
  const aliasImports: ReferenceIssue[] = [];
  const ambiguousImports: ReferenceIssue[] = [];
  const rootEscapeImports: ReferenceIssue[] = [];
  const resolutionWarnings: ResolutionWarning[] = [];
  const unsupportedForms: AnalysisResult['unsupportedForms'] = [];
  const parseFailures: AnalysisResult['parseFailures'] = [];
  const truncationReasons: string[] = [];
  let truncated = false;

  for (const file of normalizedFiles) {
    if (!file.supported) {
      nodes.push({ path: file.path, language: file.language, hasParseError: false });
      continue;
    }

    const parsed = parseSourceFile(file.path, file.content, file.language);
    const hasParseError = parsed.parseFailures.length > 0;
    nodes.push({ path: file.path, language: file.language, hasParseError });

    for (const failure of parsed.parseFailures) {
      parseFailures.push(failure);
    }
    for (const form of parsed.unsupportedForms) {
      unsupportedForms.push(form);
    }

    for (const ref of parsed.references) {
      const resolved = resolveSpecifier(file.path, ref.lookupSpecifier, moduleIndex);

      if (resolved.status === 'resolved') {
        const key = `${file.path}\0${resolved.resolvedPath}`;
        const existing = edgeMap.get(key);
        const site: ImportEvidence = {
          line: ref.line,
          column: ref.column,
          specifier: ref.specifier,
          kind: ref.kind,
          typeOnly: ref.typeOnly,
        };

        if (existing) {
          existing.sites.push(site);
        } else if (edgeMap.size >= limits.maxEdges) {
          truncated = true;
          if (!truncationReasons.includes(`Edge collection capped at maxEdges=${limits.maxEdges}.`)) {
            truncationReasons.push(`Edge collection capped at maxEdges=${limits.maxEdges}.`);
          }
          continue;
        } else {
          edgeMap.set(key, {
            from: file.path,
            to: resolved.resolvedPath,
            sites: [site],
          });
        }

        if (resolved.shadowedCandidates.length > 0) {
          resolutionWarnings.push({
            from: file.path,
            specifier: ref.specifier,
            line: ref.line,
            column: ref.column,
            resolvedTo: resolved.resolvedPath,
            shadowedCandidates: resolved.shadowedCandidates,
            message: `Resolved "${ref.specifier}" to "${resolved.resolvedPath}" by precedence; shadowed candidates: ${resolved.shadowedCandidates.join(', ')}.`,
          });
        }
        continue;
      }

      const issue: ReferenceIssue = {
        from: file.path,
        category: resolved.status,
        specifier: ref.specifier,
        line: ref.line,
        column: ref.column,
        kind: ref.kind,
        typeOnly: ref.typeOnly,
        message: resolved.message,
        ...(resolved.candidates ? { candidates: resolved.candidates } : {}),
      };

      switch (resolved.status) {
        case 'external':
          externalImports.push(issue);
          break;
        case 'unsupported-scheme':
          unsupportedSchemeImports.push(issue);
          break;
        case 'alias':
          aliasImports.push(issue);
          break;
        case 'ambiguous':
          ambiguousImports.push(issue);
          break;
        case 'root-escape':
          rootEscapeImports.push(issue);
          break;
        case 'unresolved':
          unresolvedImports.push(issue);
          break;
      }
    }
  }

  const edges: StaticDependencyEdge[] = [];
  for (const entry of edgeMap.values()) {
    const sortedSites = [...entry.sites].sort(compareEvidence);
    const hasStaticImport = sortedSites.some((site) => site.kind === 'static-import');
    const first = sortedSites[0];

    edges.push({
      from: entry.from,
      to: entry.to,
      location: {
        line: first.line,
        column: first.column,
        specifier: first.specifier,
      },
      evidence: hasStaticImport ? 'static-import' : 're-export',
      typeOnly: sortedSites.every((site) => site.typeOnly),
      sites: sortedSites,
    });
  }

  edges.sort((a, b) => compareLex(a.from, b.from) || compareLex(a.to, b.to));
  externalImports.sort(compareIssue);
  unsupportedSchemeImports.sort(compareIssue);
  unresolvedImports.sort(compareIssue);
  aliasImports.sort(compareIssue);
  ambiguousImports.sort(compareIssue);
  rootEscapeImports.sort(compareIssue);
  resolutionWarnings.sort(
    (a, b) =>
      compareLex(a.from, b.from) || a.line - b.line || a.column - b.column || compareLex(a.specifier, b.specifier),
  );
  unsupportedForms.sort(
    (a, b) => compareLex(a.from, b.from) || a.line - b.line || a.column - b.column,
  );
  parseFailures.sort(
    (a, b) => compareLex(a.path, b.path) || a.line - b.line || a.column - b.column || a.code - b.code,
  );

  const cycleOutput = detectDirectedCycles(
    nodes.map((node) => node.path),
    edges,
    limits,
  );
  if (cycleOutput.truncated) {
    truncated = true;
    truncationReasons.push(...cycleOutput.reasons);
  }

  return {
    nodes,
    edges,
    externalImports,
    unsupportedSchemeImports,
    unresolvedImports,
    aliasImports,
    ambiguousImports,
    rootEscapeImports,
    resolutionWarnings,
    unsupportedForms,
    parseFailures,
    cycles: cycleOutput.cycles,
    truncated,
    truncationReasons,
    stats: {
      fileCount: nodes.length,
      edgeCount: edges.length,
      cycleCount: cycleOutput.cycles.length,
      externalCount: externalImports.length,
      unsupportedSchemeCount: unsupportedSchemeImports.length,
      unresolvedCount: unresolvedImports.length,
      aliasCount: aliasImports.length,
      ambiguousCount: ambiguousImports.length,
      rootEscapeCount: rootEscapeImports.length,
      unsupportedCount: unsupportedForms.length,
      parseFailureCount: parseFailures.length,
    },
  };
}

export {
  AnalysisError,
  DEFAULT_ANALYSIS_LIMITS,
  DEMO_FIXTURE_EXPECTED,
  EXTENSION_PRECEDENCE,
  INDEX_PRECEDENCE,
  computeReverseImpact,
  createDemoFixture,
  normalizeProjectPath,
};

export type {
  AffectedFile,
  AnalysisLimits,
  AnalysisResult,
  AnalysisStats,
  AnalyzedFileNode,
  DependencyEvidenceKind,
  DirectedCycle,
  DirectedCycleStep,
  ImpactPathStep,
  ImpactResult,
  ImportEvidence,
  ImportLocation,
  ParseDiagnostic,
  ReferenceIssue,
  ResolutionCategory,
  ResolutionWarning,
  SourceFileInput,
  StaticDependencyEdge,
  SupportedLanguage,
  UnsupportedFormDiagnostic,
  UnsupportedFormKind,
} from '../shared/types.js';
