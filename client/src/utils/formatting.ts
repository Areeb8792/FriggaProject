import type { AnalyzedFileNode, SupportedLanguage } from '../../../shared/types';
import { ApiClientError } from '../api/reports';

export interface LanguageBreakdownItem {
  language: SupportedLanguage;
  label: string;
  count: number;
  percentage: number;
}

const LANGUAGE_LABELS: Record<SupportedLanguage, string> = {
  typescript: 'TypeScript',
  tsx: 'TSX',
  javascript: 'JavaScript',
  jsx: 'JSX',
  unknown: 'Other',
};

export function computeLanguageBreakdown(nodes: readonly AnalyzedFileNode[]): LanguageBreakdownItem[] {
  if (nodes.length === 0) return [];
  const counts = new Map<SupportedLanguage, number>();
  for (const node of nodes) {
    counts.set(node.language, (counts.get(node.language) ?? 0) + 1);
  }

  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([language, count]) => ({
      language,
      label: LANGUAGE_LABELS[language],
      count,
      percentage: Math.round((count / nodes.length) * 100),
    }));
}

export function formatShortSha(sha: string): string {
  if (!sha) return '—';
  if (/^[0-9a-f]{12,}$/i.test(sha)) {
    return sha.slice(0, 7);
  }
  return sha;
}

export function formatTimestamp(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

export function formatLanguageShort(language: SupportedLanguage): string {
  switch (language) {
    case 'typescript':
      return 'TS';
    case 'tsx':
      return 'TSX';
    case 'javascript':
      return 'JS';
    case 'jsx':
      return 'JSX';
    default:
      return 'FILE';
  }
}

export function describeApiError(error: unknown): {
  title: string;
  message: string;
  code?: string;
} {
  if (error instanceof ApiClientError) {
    if (error.code === 'GITHUB_RATE_LIMIT') {
      return {
        title: 'GitHub API rate limit reached',
        code: error.code,
        message: error.message,
      };
    }
    if (error.code === 'RATE_LIMIT_EXCEEDED') {
      const waitNote = error.retryAfterSeconds
        ? ` Wait about ${error.retryAfterSeconds}s before retrying.`
        : '';
      return {
        title: 'Too many requests',
        code: error.code,
        message: `${error.message}${waitNote}`,
      };
    }
    if (error.code === 'PRIVATE_REPOSITORY') {
      return {
        title: 'Private repository rejected',
        code: error.code,
        message: error.message,
      };
    }
    if (error.code === 'DATABASE_UNAVAILABLE') {
      return {
        title: 'Database unavailable',
        code: error.code,
        message: error.message,
      };
    }
    return {
      title: 'Request failed',
      code: error.code,
      message: error.message,
    };
  }

  return {
    title: 'Unexpected error',
    message: error instanceof Error ? error.message : 'Something went wrong while contacting RepoLens.',
  };
}
