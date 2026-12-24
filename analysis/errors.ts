import type { AnalysisLimits } from '../shared/types.js';

export type AnalysisErrorCode =
  | 'INVALID_PATH'
  | 'ROOT_ESCAPE'
  | 'DUPLICATE_FILE'
  | 'LIMIT_EXCEEDED'
  | 'FILE_NOT_FOUND';

export class AnalysisError extends Error {
  readonly code: AnalysisErrorCode;

  constructor(code: AnalysisErrorCode, message: string) {
    super(message);
    this.name = 'AnalysisError';
    this.code = code;
  }
}

export const DEFAULT_ANALYSIS_LIMITS: Readonly<AnalysisLimits> = {
  maxFiles: 2_000,
  maxFileBytes: 1_048_576,
  maxEdges: 20_000,
  maxCycles: 100,
  maxCycleLength: 20,
  maxCycleSteps: 10_000,
  maxImpactVisited: 5_000,
  maxImpactDepth: 100,
};

export function resolveAnalysisLimits(partial?: Partial<AnalysisLimits>): AnalysisLimits {
  const limits: AnalysisLimits = { ...DEFAULT_ANALYSIS_LIMITS, ...partial };
  for (const [key, value] of Object.entries(limits)) {
    if (!Number.isInteger(value) || value < 1) {
      throw new AnalysisError(
        'LIMIT_EXCEEDED',
        `Analysis limit "${key}" must be a positive integer, received ${String(value)}.`,
      );
    }
  }
  return limits;
}
