import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, ExternalLink, FolderClock, LogIn, LogOut, RefreshCw, ShieldAlert, User } from 'lucide-react';
import type { AuthSessionResponse } from '../../../../shared/types';
import { formatTimestamp } from '../../utils/formatting';

interface AccountControlProps {
  authSession: AuthSessionResponse | null;
  isCheckingAuth: boolean;
  isRedirectingToGitHub: boolean;
  isLoggingOut: boolean;
  savedReportsTotal: number | null;
  onStartGitHubSignIn: () => void;
  onSignOut: () => void;
  onRetryAuth: () => void;
  onOpenReports: () => void;
}

export function AccountControl({
  authSession,
  isCheckingAuth,
  isRedirectingToGitHub,
  isLoggingOut,
  savedReportsTotal,
  onStartGitHubSignIn,
  onSignOut,
  onRetryAuth,
  onOpenReports,
}: AccountControlProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuId = useId();

  useEffect(() => {
    setAvatarFailed(false);
  }, [authSession?.user?.avatarUrl]);

  useEffect(() => {
    if (!menuOpen) {
      return;
    }

    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  if (!authSession && isCheckingAuth) {
    return (
      <span className="header-indicator" aria-busy="true" title="Checking authentication session">
        <span>Session…</span>
      </span>
    );
  }

  if (!authSession || authSession.status === 'disabled') {
    return (
      <span
        className="header-indicator"
        title="Guest-only mode: GitHub OAuth credentials are not configured on this server"
      >
        <User size={11} aria-hidden="true" />
        <span>Guest mode</span>
      </span>
    );
  }

  if (authSession.status === 'unavailable') {
    return (
      <div className="account-inline-group">
        <span
          className="header-indicator header-indicator--warn"
          title="GitHub account session verification is unavailable while storage is offline"
        >
          <ShieldAlert size={11} aria-hidden="true" />
          <span>Auth offline</span>
        </span>
        <button
          type="button"
          className="btn btn--header-outline btn--sm"
          onClick={onRetryAuth}
          disabled={isCheckingAuth}
        >
          <RefreshCw size={11} className={isCheckingAuth ? 'spinner' : ''} aria-hidden="true" />
          <span>Retry</span>
        </button>
      </div>
    );
  }

  if (!authSession.authenticated || !authSession.user) {
    return (
      <a
        href="/api/auth/github"
        className="btn btn--header-outline btn--sm"
        onClick={() => onStartGitHubSignIn()}
        aria-busy={isRedirectingToGitHub}
        title="Sign in with GitHub for cross-device report history (guest mode stays separate)"
      >
        <LogIn size={12} aria-hidden="true" />
        <span>{isRedirectingToGitHub ? 'Redirecting…' : 'Sign in with GitHub'}</span>
      </a>
    );
  }

  const { user, retention, sessionExpiresAt } = authSession;
  const savedCount = savedReportsTotal ?? authSession.savedReportCount ?? 0;

  return (
    <div className="account-menu-wrap" ref={containerRef}>
      <button
        ref={triggerRef}
        type="button"
        className="btn btn--header-outline btn--sm account-trigger"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-controls={menuOpen ? menuId : undefined}
        onClick={() => setMenuOpen((prev) => !prev)}
      >
        {user.avatarUrl && !avatarFailed ? (
          <img
            src={user.avatarUrl}
            alt=""
            className="account-avatar"
            width={16}
            height={16}
            onError={() => setAvatarFailed(true)}
          />
        ) : (
          <span className="account-avatar account-avatar--fallback" aria-hidden="true">
            {user.login.slice(0, 1).toUpperCase()}
          </span>
        )}
        <span className="mono">@{user.login}</span>
        <ChevronDown size={12} aria-hidden="true" />
      </button>

      {menuOpen && (
        <div
          id={menuId}
          className="account-popover"
          role="menu"
          aria-label="GitHub account details"
        >
          <div className="account-popover-head">
            <div className="account-popover-title">
              <strong>{user.name ?? `@${user.login}`}</strong>
              <span className="mono muted" style={{ fontSize: '0.7rem' }}>
                @{user.login}
                {user.githubId > 0 ? ` · #${user.githubId}` : ''}
              </span>
            </div>
            <span className="tag-chip tag-chip--ok">GitHub Account</span>
          </div>

          <dl className="account-meta-list mono">
            <div>
              <dt>Saved reports</dt>
              <dd>
                {savedCount} / {retention.maxReportsPerSession}
              </dd>
            </div>
            <div>
              <dt>Retention</dt>
              <dd>
                {retention.accountReportTtlDays}d account · {retention.guestReportTtlDays}d guest
              </dd>
            </div>
            {sessionExpiresAt && (
              <div>
                <dt>Session valid until</dt>
                <dd>{formatTimestamp(sessionExpiresAt)}</dd>
              </div>
            )}
          </dl>

          <p className="account-isolation-note muted">
            Account history is isolated from browser guest sessions and synced by stable GitHub user
            ID.
          </p>

          <div className="account-popover-actions">
            <button
              type="button"
              className="account-action-btn"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                onOpenReports();
              }}
            >
              <FolderClock size={13} aria-hidden="true" />
              <span>Open Saved Reports</span>
            </button>

            <a
              href={user.profileUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="account-action-btn"
              role="menuitem"
              onClick={() => setMenuOpen(false)}
            >
              <ExternalLink size={13} aria-hidden="true" />
              <span>GitHub Profile</span>
            </a>

            <button
              type="button"
              className="account-action-btn account-action-btn--danger"
              role="menuitem"
              disabled={isLoggingOut}
              onClick={() => {
                setMenuOpen(false);
                onSignOut();
              }}
            >
              <LogOut size={13} aria-hidden="true" />
              <span>{isLoggingOut ? 'Signing out…' : 'Sign out'}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
