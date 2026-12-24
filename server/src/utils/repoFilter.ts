import type { SkippedFileCounts } from '../../../shared/types.js';

export const PRIMARY_SOURCE_EXTENSIONS = new Set(['.js', '.jsx', '.ts', '.tsx']);

const EXCLUDED_DIR_SEGMENTS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'out',
  'coverage',
  'vendor',
  '.next',
  '.nuxt',
  '.svelte-kit',
  '.turbo',
  '.cache',
  'tmp',
  'temp',
  '__snapshots__',
]);

const EXCLUDED_FILE_PATTERNS: readonly RegExp[] = [
  /\.min\.(js|jsx|ts|tsx)$/i,
  /\.bundle\.(js|jsx|ts|tsx)$/i,
  /\.chunk\.(js|jsx|ts|tsx)$/i,
  /\.map$/i,
  /^\.env($|\.)/i,
  /\.(pem|key|p12|pfx|crt|sqlite|sqlite3|db)$/i,
];

export interface GitHubTreeEntryInput {
  path: string;
  mode: string;
  type: 'blob' | 'tree' | 'commit' | string;
  sha: string;
  size?: number;
}

export interface SelectedRepoFile {
  path: string;
  sha: string;
  size: number;
  priority: number;
}

export interface FilterRepoTreeResult {
  selected: SelectedRepoFile[];
  totalTreeEntries: number;
  supportedSourceFiles: number;
  skippedByReason: SkippedFileCounts;
  limitReached: string[];
}

function getExtension(filePath: string): string {
  const slash = filePath.lastIndexOf('/');
  const base = slash >= 0 ? filePath.slice(slash + 1) : filePath;
  const dot = base.lastIndexOf('.');
  if (dot <= 0) {
    return '';
  }
  return base.slice(dot).toLowerCase();
}

function isExcludedPath(filePath: string): boolean {
  const segments = filePath.split('/');
  const fileName = segments[segments.length - 1] ?? '';

  for (let i = 0; i < segments.length - 1; i += 1) {
    if (EXCLUDED_DIR_SEGMENTS.has(segments[i].toLowerCase())) {
      return true;
    }
  }

  for (const pattern of EXCLUDED_FILE_PATTERNS) {
    if (pattern.test(fileName)) {
      return true;
    }
  }

  return false;
}

/**
 * Assigns lower priority numbers to primary application source files so
 * bounded repository subsets capture core runtime modules before tests/configs.
 */
function scoreFilePriority(filePath: string): number {
  const lower = filePath.toLowerCase();
  const isDeclaration = lower.endsWith('.d.ts');
  const isTestOrFixture =
    /(^|\/)(__tests__|__mocks__|tests?|spec|fixtures?|examples?|stories)(\/|$)/.test(lower) ||
    /\.(test|spec|stories)\.(js|jsx|ts|tsx)$/i.test(lower);
  const isConfigFile = /\.(config|setup)\.(js|jsx|ts|tsx)$/i.test(lower);

  if (isDeclaration) return 50;
  if (isTestOrFixture) return 40;
  if (isConfigFile) return 30;
  if (/^(src|app|server|client|lib|packages|shared|analysis)\//.test(lower)) return 10;
  return 20;
}

export function selectRepositoryFiles(
  entries: readonly GitHubTreeEntryInput[],
  maxFiles: number,
  maxFileBytes: number,
): FilterRepoTreeResult {
  const skippedByReason: SkippedFileCounts = {
    excludedPath: 0,
    unsupportedExtension: 0,
    oversizedFile: 0,
    totalBytesBudget: 0,
    fileCountLimit: 0,
    nonBlobOrSymlink: 0,
  };

  const candidates: SelectedRepoFile[] = [];
  let supportedSourceFiles = 0;

  for (const entry of entries) {
    // Reject non-blobs (trees, submodules) and symlinks (git mode 120000).
    if (entry.type !== 'blob' || entry.mode === '120000') {
      skippedByReason.nonBlobOrSymlink += 1;
      continue;
    }

    if (isExcludedPath(entry.path)) {
      skippedByReason.excludedPath += 1;
      continue;
    }

    const ext = getExtension(entry.path);
    if (!PRIMARY_SOURCE_EXTENSIONS.has(ext)) {
      skippedByReason.unsupportedExtension += 1;
      continue;
    }

    supportedSourceFiles += 1;
    const size = typeof entry.size === 'number' && entry.size >= 0 ? entry.size : 0;
    if (size > maxFileBytes) {
      skippedByReason.oversizedFile += 1;
      continue;
    }

    candidates.push({
      path: entry.path,
      sha: entry.sha,
      size,
      priority: scoreFilePriority(entry.path),
    });
  }

  candidates.sort((a, b) => a.priority - b.priority || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  const selected = candidates.slice(0, maxFiles);
  skippedByReason.fileCountLimit = Math.max(0, candidates.length - selected.length);

  const limitReached: string[] = [];
  if (skippedByReason.oversizedFile > 0) {
    limitReached.push(`maxFileBytes=${maxFileBytes}`);
  }
  if (skippedByReason.fileCountLimit > 0) {
    limitReached.push(`maxFiles=${maxFiles}`);
  }

  return {
    selected,
    totalTreeEntries: entries.length,
    supportedSourceFiles,
    skippedByReason,
    limitReached,
  };
}
