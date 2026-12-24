import type { SupportedLanguage } from '../shared/types.js';
import { AnalysisError } from './errors.js';

export const SUPPORTED_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx'] as const;

export function compareLex(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function hasWindowsDrivePrefix(value: string): boolean {
  return /^[a-zA-Z]:/.test(value);
}

function isAbsoluteLikePath(value: string): boolean {
  return value.startsWith('/') || hasWindowsDrivePrefix(value);
}

/**
 * Normalizes a project-relative path into canonical POSIX format.
 * Rejects absolute paths, drive letters, null bytes, empty paths, and root escapes.
 */
export function normalizeProjectPath(rawPath: string): string {
  if (typeof rawPath !== 'string' || rawPath.trim().length === 0) {
    throw new AnalysisError('INVALID_PATH', 'File path must be a non-empty string.');
  }
  if (rawPath.includes('\0')) {
    throw new AnalysisError('INVALID_PATH', `File path contains a null byte: ${JSON.stringify(rawPath)}`);
  }

  const unified = rawPath.replace(/\\/g, '/');

  if (isAbsoluteLikePath(unified)) {
    throw new AnalysisError(
      'ROOT_ESCAPE',
      `Absolute paths are not allowed inside a project root: "${rawPath}".`,
    );
  }

  const segments = unified.split('/');
  const resolved: string[] = [];

  for (const segment of segments) {
    if (segment === '' || segment === '.') {
      continue;
    }
    if (segment === '..') {
      if (resolved.length === 0) {
        throw new AnalysisError(
          'ROOT_ESCAPE',
          `Project path escapes repository root: "${rawPath}".`,
        );
      }
      resolved.pop();
      continue;
    }
    resolved.push(segment);
  }

  if (resolved.length === 0) {
    throw new AnalysisError('INVALID_PATH', `File path does not name a file: "${rawPath}".`);
  }

  const normalized = resolved.join('/');
  if (isAbsoluteLikePath(normalized)) {
    throw new AnalysisError(
      'ROOT_ESCAPE',
      `Absolute paths are not allowed inside a project root: "${rawPath}".`,
    );
  }

  return normalized;
}

export function getDirectorySegments(normalizedFilePath: string): string[] {
  const parts = normalizedFilePath.split('/');
  parts.pop();
  return parts;
}

export function getFileExtension(normalizedPath: string): string {
  const lastSlash = normalizedPath.lastIndexOf('/');
  const basename = lastSlash >= 0 ? normalizedPath.slice(lastSlash + 1) : normalizedPath;
  const dotIndex = basename.lastIndexOf('.');
  if (dotIndex <= 0) {
    return '';
  }
  return basename.slice(dotIndex).toLowerCase();
}

export function classifyFileLanguage(normalizedPath: string): {
  extension: string;
  language: SupportedLanguage;
  supported: boolean;
} {
  const extension = getFileExtension(normalizedPath);
  switch (extension) {
    case '.ts':
    case '.mts':
    case '.cts':
      return { extension, language: 'typescript', supported: true };
    case '.tsx':
      return { extension, language: 'tsx', supported: true };
    case '.js':
    case '.mjs':
    case '.cjs':
      return { extension, language: 'javascript', supported: true };
    case '.jsx':
      return { extension, language: 'jsx', supported: true };
    default:
      return { extension, language: 'unknown', supported: false };
  }
}

export function isRelativeSpecifier(specifier: string): boolean {
  return (
    specifier === '.' ||
    specifier === '..' ||
    specifier.startsWith('./') ||
    specifier.startsWith('../') ||
    specifier.startsWith('.\\') ||
    specifier.startsWith('..\\')
  );
}

export function isAbsoluteOrEscapingSpecifier(specifier: string): boolean {
  if (specifier.includes('\0')) {
    return true;
  }
  const unified = specifier.replace(/\\/g, '/');
  return unified.startsWith('/') || hasWindowsDrivePrefix(unified);
}

/**
 * Identifies URL-based module specifiers (e.g. `https://`, `file:`, `data:`, `blob:`)
 * that RepoLens never fetches or accesses. Leaves built-in prefixes like `node:` alone.
 */
export function isUnsupportedUrlSchemeSpecifier(specifier: string): boolean {
  return /^(?:[a-zA-Z][a-zA-Z0-9+.-]*:\/\/|(?:file|data|blob|http|https):)/i.test(specifier);
}

/**
 * Conservatively identifies common non-relative path aliases that cannot be resolved
 * without project-specific bundler or tsconfig path mappings.
 */
export function isAliasSpecifier(specifier: string): boolean {
  return (
    specifier.startsWith('@/') ||
    specifier.startsWith('~/') ||
    specifier.startsWith('#') ||
    /^\$[a-zA-Z0-9_-]+(\/|$)/.test(specifier)
  );
}

export type RelativeBaseResult =
  | { ok: true; candidateBase: string; trailingSlash: boolean }
  | { ok: false; reason: string };

/**
 * Resolves a relative module specifier against the importing file's directory
 * without allowing traversal above the project root.
 */
export function resolveRelativeBase(fromPath: string, specifier: string): RelativeBaseResult {
  if (specifier.includes('\0')) {
    return { ok: false, reason: 'Import specifier contains a null byte.' };
  }

  const unified = specifier.replace(/\\/g, '/');
  const trailingSlash =
    unified.endsWith('/') ||
    unified === '.' ||
    unified === '..' ||
    unified.endsWith('/.') ||
    unified.endsWith('/..');
  const resolved = getDirectorySegments(fromPath);

  for (const segment of unified.split('/')) {
    if (segment === '' || segment === '.') {
      continue;
    }
    if (segment === '..') {
      if (resolved.length === 0) {
        return {
          ok: false,
          reason: `Relative specifier "${specifier}" from "${fromPath}" escapes project root.`,
        };
      }
      resolved.pop();
      continue;
    }
    resolved.push(segment);
  }

  const candidateBase = resolved.join('/');
  if (isAbsoluteLikePath(candidateBase)) {
    return {
      ok: false,
      reason: `Relative specifier "${specifier}" from "${fromPath}" resolves to an absolute path "${candidateBase}".`,
    };
  }

  return { ok: true, candidateBase, trailingSlash };
}
