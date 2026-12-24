import {
  SUPPORTED_EXTENSIONS,
  compareLex,
  getFileExtension,
  isAbsoluteOrEscapingSpecifier,
  isAliasSpecifier,
  isRelativeSpecifier,
  isUnsupportedUrlSchemeSpecifier,
  resolveRelativeBase,
} from './paths.js';

/**
 * Documented deterministic resolution precedence for relative imports:
 * 1. Exact file path match (when specifier matches a project file directly)
 * 2. ESM JS-extension fallback to TypeScript source (only when exact file does not exist):
 *    - `.js` -> `.ts`, then `.tsx`
 *    - `.jsx` -> `.tsx`
 *    - `.mjs` -> `.mts`
 *    - `.cjs` -> `.cts`
 * 3. Extensionless file probing in order: `.ts`, `.tsx`, `.js`, `.jsx`
 * 4. Directory index probing in order: `/index.ts`, `/index.tsx`, `/index.js`, `/index.jsx`
 */
export const EXTENSION_PRECEDENCE = SUPPORTED_EXTENSIONS;
export const INDEX_PRECEDENCE = [
  '/index.ts',
  '/index.tsx',
  '/index.js',
  '/index.jsx',
] as const;

const JS_TO_TS_FALLBACKS: Readonly<Record<string, readonly string[]>> = {
  '.js': ['.ts', '.tsx'],
  '.jsx': ['.tsx'],
  '.mjs': ['.mts'],
  '.cjs': ['.cts'],
};

const EXPLICIT_TS_EXTENSIONS = new Set<string>(['.ts', '.tsx', '.mts', '.cts']);

export interface ModuleIndex {
  exact: Set<string>;
  byLower: Map<string, string[]>;
}

export function buildModuleIndex(normalizedPaths: readonly string[]): ModuleIndex {
  const exact = new Set<string>();
  const byLower = new Map<string, string[]>();

  for (const filePath of normalizedPaths) {
    exact.add(filePath);
    const key = filePath.toLowerCase();
    const bucket = byLower.get(key);
    if (bucket) {
      bucket.push(filePath);
    } else {
      byLower.set(key, [filePath]);
    }
  }

  for (const bucket of byLower.values()) {
    bucket.sort(compareLex);
  }

  return { exact, byLower };
}

export type ResolveResult =
  | {
      status: 'resolved';
      resolvedPath: string;
      shadowedCandidates: string[];
    }
  | {
      status: 'external' | 'unsupported-scheme' | 'alias' | 'unresolved' | 'root-escape';
      message: string;
      candidates?: string[];
    }
  | {
      status: 'ambiguous';
      message: string;
      candidates: string[];
    };

function buildCandidatePaths(candidateBase: string, trailingSlash: boolean): string[] {
  const candidates: string[] = [];

  if (candidateBase.length === 0) {
    for (const ext of EXTENSION_PRECEDENCE) {
      candidates.push(`index${ext}`);
    }
    return candidates;
  }

  if (trailingSlash) {
    for (const indexSuffix of INDEX_PRECEDENCE) {
      candidates.push(`${candidateBase}${indexSuffix}`);
    }
    return candidates;
  }

  // 1. Exact path match
  candidates.push(candidateBase);

  // 2. TypeScript ESM extension fallback (e.g. "./pricing.js" -> "pricing.ts")
  //    or explicit TS extension (exact match only; never probe "missing.ts.ts").
  const explicitExt = getFileExtension(candidateBase);
  const fallbacks = JS_TO_TS_FALLBACKS[explicitExt];
  if (fallbacks) {
    const stem = candidateBase.slice(0, candidateBase.length - explicitExt.length);
    for (const fallbackExt of fallbacks) {
      candidates.push(`${stem}${fallbackExt}`);
    }
    return candidates;
  }
  if (EXPLICIT_TS_EXTENSIONS.has(explicitExt)) {
    return candidates;
  }

  // 3. Extensionless file matches in documented precedence order
  for (const ext of EXTENSION_PRECEDENCE) {
    candidates.push(`${candidateBase}${ext}`);
  }

  // 4. Directory index matches in documented precedence order
  for (const indexSuffix of INDEX_PRECEDENCE) {
    candidates.push(`${candidateBase}${indexSuffix}`);
  }

  return candidates;
}

export function resolveSpecifier(
  fromPath: string,
  specifier: string,
  index: ModuleIndex,
): ResolveResult {
  if (isAbsoluteOrEscapingSpecifier(specifier)) {
    return {
      status: 'root-escape',
      message: `Absolute or unsafe import path "${specifier}" from "${fromPath}" is rejected.`,
    };
  }

  if (!isRelativeSpecifier(specifier)) {
    if (specifier.length === 0) {
      return {
        status: 'unresolved',
        message: `Empty module specifier in "${fromPath}" cannot be resolved.`,
      };
    }

    if (isAliasSpecifier(specifier)) {
      return {
        status: 'alias',
        message: `Unsupported path alias "${specifier}" from "${fromPath}". RepoLens does not read tsconfig/bundler alias maps.`,
      };
    }

    if (isUnsupportedUrlSchemeSpecifier(specifier)) {
      return {
        status: 'unsupported-scheme',
        message: `Unsupported URL scheme specifier "${specifier}" from "${fromPath}". RepoLens does not fetch or access URL-based modules.`,
      };
    }

    return {
      status: 'external',
      message: `External package or built-in specifier "${specifier}".`,
    };
  }

  const baseResult = resolveRelativeBase(fromPath, specifier);
  if (!baseResult.ok) {
    return {
      status: 'root-escape',
      message: baseResult.reason,
    };
  }

  const orderedCandidates = buildCandidatePaths(baseResult.candidateBase, baseResult.trailingSlash);
  const exactMatches: string[] = [];
  const seenExact = new Set<string>();

  for (const candidate of orderedCandidates) {
    if (index.exact.has(candidate) && !seenExact.has(candidate)) {
      seenExact.add(candidate);
      exactMatches.push(candidate);
    }
  }

  if (exactMatches.length > 0) {
    return {
      status: 'resolved',
      resolvedPath: exactMatches[0],
      shadowedCandidates: exactMatches.slice(1),
    };
  }

  // No exact case-sensitive match: check case-insensitive collisions to detect ambiguity honestly.
  const caseMatches: string[] = [];
  const seenCase = new Set<string>();
  for (const candidate of orderedCandidates) {
    const matches = index.byLower.get(candidate.toLowerCase());
    if (!matches) continue;
    for (const match of matches) {
      if (!seenCase.has(match)) {
        seenCase.add(match);
        caseMatches.push(match);
      }
    }
  }

  if (caseMatches.length > 1) {
    caseMatches.sort(compareLex);
    return {
      status: 'ambiguous',
      message: `Import "${specifier}" from "${fromPath}" ambiguously matches multiple files (case-insensitive): ${caseMatches.join(', ')}.`,
      candidates: caseMatches,
    };
  }

  if (caseMatches.length === 1) {
    return {
      status: 'unresolved',
      message: `Import "${specifier}" from "${fromPath}" did not match exact casing; closest file is "${caseMatches[0]}".`,
      candidates: caseMatches,
    };
  }

  return {
    status: 'unresolved',
    message: `Could not resolve relative import "${specifier}" from "${fromPath}" within the project.`,
  };
}
