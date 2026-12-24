import {
  AnalysisError,
  analyzeProject,
  computeReverseImpact,
  createDemoFixture,
} from '../../../analysis/index.js';
import type {
  AnalysisResult,
  CoverageMetadata,
  ImpactResult,
  RepositoryMetadata,
  SourceFileInput,
} from '../../../shared/types.js';
import { HttpError } from '../middleware/errorHandler.js';

export const ENGINE_VERSION = '2.0.0';

export const SAMPLE_REPOSITORY_METADATA: RepositoryMetadata = {
  owner: 'repolens',
  name: 'sample-checkout',
  fullName: 'repolens/sample-checkout',
  url: 'https://github.com/repolens/sample-checkout',
  defaultBranch: 'main',
  commitSha: 'sample-fixture-v1',
  primaryLanguage: 'TypeScript',
  isPrivate: false,
  description: 'Built-in seven-module static dependency & cycle demonstration repository.',
};

export interface AnalyzedSnapshot {
  analysis: AnalysisResult;
  durationMs: number;
}

export function buildSampleCoverage(fileCount: number): CoverageMetadata {
  return {
    complete: true,
    totalTreeEntries: fileCount,
    supportedSourceFiles: fileCount,
    analyzedFiles: fileCount,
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
  };
}

export function runStaticAnalysis(files: readonly SourceFileInput[]): AnalyzedSnapshot {
  const startedAt = performance.now();
  try {
    const analysis = analyzeProject(files);
    const durationMs = Math.max(1, Math.round(performance.now() - startedAt));
    return { analysis, durationMs };
  } catch (error) {
    if (error instanceof AnalysisError) {
      const status = error.code === 'LIMIT_EXCEEDED' ? 413 : 400;
      throw new HttpError(status, error.code, error.message);
    }
    throw error;
  }
}

export function runSampleAnalysis(): AnalyzedSnapshot & {
  repository: RepositoryMetadata;
  coverage: CoverageMetadata;
} {
  const files = createDemoFixture();
  const snapshot = runStaticAnalysis(files);
  return {
    ...snapshot,
    repository: SAMPLE_REPOSITORY_METADATA,
    coverage: buildSampleCoverage(files.length),
  };
}

export function runImpactAnalysis(
  analysis: Pick<AnalysisResult, 'nodes' | 'edges' | 'truncated' | 'truncationReasons'>,
  filePath: string,
): ImpactResult {
  try {
    return computeReverseImpact(analysis, filePath);
  } catch (error) {
    if (error instanceof AnalysisError) {
      if (error.code === 'FILE_NOT_FOUND') {
        throw new HttpError(404, 'FILE_NOT_FOUND', error.message);
      }
      if (error.code === 'INVALID_PATH' || error.code === 'ROOT_ESCAPE') {
        throw new HttpError(400, 'INVALID_FILE_PATH', error.message);
      }
      throw new HttpError(400, error.code, error.message);
    }
    throw error;
  }
}
