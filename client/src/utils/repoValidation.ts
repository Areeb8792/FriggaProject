const OWNER_REGEX = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const REPO_REGEX = /^[A-Za-z0-9._-]{1,100}$/;

export type RepositoryValidationResult =
  | { valid: true; normalizedLabel: string }
  | { valid: false; message: string };

/**
 * Lightweight client check matching server rules for `https://github.com/owner/repo[.git][/]`
 * or `owner/repo` shorthand before sending a request.
 */
export function validateGitHubRepositoryInput(raw: string): RepositoryValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      valid: false,
      message: 'Enter a public GitHub URL (https://github.com/owner/repository) or owner/repository.',
    };
  }
  if (trimmed.length > 300 || /\s/.test(trimmed)) {
    return {
      valid: false,
      message: 'Repository input cannot contain spaces or exceed 300 characters.',
    };
  }

  let owner = '';
  let repoSegment = '';

  if (trimmed.includes('://') || trimmed.toLowerCase().startsWith('github.com/')) {
    const candidate = trimmed.toLowerCase().startsWith('github.com/')
      ? `https://${trimmed}`
      : trimmed;
    let parsed: URL;
    try {
      parsed = new URL(candidate);
    } catch {
      return { valid: false, message: 'Enter a valid public GitHub repository URL.' };
    }

    if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'github.com') {
      return {
        valid: false,
        message: 'Only public https://github.com/owner/repository URLs are supported.',
      };
    }

    if (parsed.username || parsed.password || parsed.port || parsed.search || parsed.hash) {
      return {
        valid: false,
        message: 'Repository URL must not include credentials, ports, query strings, or fragments.',
      };
    }

    const segments = parsed.pathname.replace(/\/+$/, '').split('/').filter(Boolean);
    if (segments.length !== 2) {
      return {
        valid: false,
        message: 'Provide a repository root URL like https://github.com/owner/repository.',
      };
    }
    [owner, repoSegment] = segments;
  } else {
    const segments = trimmed.replace(/\/+$/, '').split('/');
    if (segments.length !== 2) {
      return {
        valid: false,
        message: 'Use https://github.com/owner/repository or owner/repository.',
      };
    }
    [owner, repoSegment] = segments;
  }

  const repo = repoSegment.endsWith('.git') ? repoSegment.slice(0, -4) : repoSegment;
  if (!OWNER_REGEX.test(owner) || !REPO_REGEX.test(repo) || repo === '.' || repo === '..') {
    return { valid: false, message: 'Enter a valid public GitHub owner and repository name.' };
  }

  return {
    valid: true,
    normalizedLabel: `${owner}/${repo}`,
  };
}
