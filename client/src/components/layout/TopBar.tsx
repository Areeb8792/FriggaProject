import type { FormEvent } from 'react';
import { GitBranch, Loader2, Play, RefreshCw, Sparkles, X } from 'lucide-react';
import type { AuthSessionResponse } from '../../../../shared/types';
import type { ServiceStatusSnapshot } from '../../api/status';
import { AccountControl } from './AccountControl';

interface TopBarProps {
  repoInput: string;
  onRepoInputChange: (value: string) => void;
  onAnalyzeSubmit: () => void;
  onLoadDemo: () => void;
  onCancelAnalysis: () => void;
  isAnalyzing: boolean;
  analyzingLabel: string | null;
  validationError: string | null;
  statusSnapshot: ServiceStatusSnapshot | null;
  isCheckingStatus: boolean;
  onRefreshStatus: () => void;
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

export function TopBar({
  repoInput,
  onRepoInputChange,
  onAnalyzeSubmit,
  onLoadDemo,
  onCancelAnalysis,
  isAnalyzing,
  analyzingLabel,
  validationError,
  statusSnapshot,
  isCheckingStatus,
  onRefreshStatus,
  authSession,
  isCheckingAuth,
  isRedirectingToGitHub,
  isLoggingOut,
  savedReportsTotal,
  onStartGitHubSignIn,
  onSignOut,
  onRetryAuth,
  onOpenReports,
}: TopBarProps) {
  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!isAnalyzing) {
      onAnalyzeSubmit();
    }
  };

  const apiOk = Boolean(statusSnapshot?.health && !statusSnapshot.error);
  const dbReady = statusSnapshot?.ready?.status === 'ready';

  return (
    <header className="topbar">
      <div className="brand">
        <span className="brand-mark" aria-hidden="true">
          <GitBranch size={15} />
        </span>
        <div className="brand-copy">
          <h1 className="brand-title">RepoLens</h1>
          <span className="brand-subtitle">Repository intelligence</span>
        </div>
      </div>

      <form className="repo-form" onSubmit={handleSubmit} noValidate aria-label="Analyze repository">
        <div className="repo-input-wrap">
          <input
            id="github-repo-input"
            type="text"
            className="repo-input"
            value={repoInput}
            onChange={(event) => onRepoInputChange(event.target.value)}
            placeholder="https://github.com/owner/repository or owner/repository"
            aria-label="GitHub repository URL"
            aria-invalid={Boolean(validationError)}
            disabled={isAnalyzing}
          />
        </div>

        <button type="submit" className="btn btn--paper" disabled={isAnalyzing}>
          {isAnalyzing ? (
            <Loader2 size={13} className="spinner" aria-hidden="true" />
          ) : (
            <Play size={13} aria-hidden="true" />
          )}
          <span>{isAnalyzing ? 'Analyzing…' : 'Analyze'}</span>
        </button>

        <button
          type="button"
          className="btn btn--header-outline"
          onClick={onLoadDemo}
          disabled={isAnalyzing}
        >
          <Sparkles size={13} aria-hidden="true" />
          <span>Demo</span>
        </button>

        {isAnalyzing && (
          <button
            type="button"
            className="btn btn--header-danger"
            onClick={onCancelAnalysis}
            title={`Cancel ${analyzingLabel ?? 'analysis'}`}
          >
            <X size={13} aria-hidden="true" />
            <span>Cancel</span>
          </button>
        )}
      </form>

      <div className="topbar-controls">
        <AccountControl
          authSession={authSession}
          isCheckingAuth={isCheckingAuth}
          isRedirectingToGitHub={isRedirectingToGitHub}
          isLoggingOut={isLoggingOut}
          savedReportsTotal={savedReportsTotal}
          onStartGitHubSignIn={onStartGitHubSignIn}
          onSignOut={onSignOut}
          onRetryAuth={onRetryAuth}
          onOpenReports={onOpenReports}
        />
        <span
          className={`header-indicator ${statusSnapshot ? (dbReady && apiOk ? 'header-indicator--ok' : 'header-indicator--warn') : ''}`}
          title="Runtime health indicator"
        >
          <span className="indicator-dot" aria-hidden="true" />
          <span>{!statusSnapshot ? 'Checking' : dbReady ? 'Live DB' : apiOk ? 'Offline DB' : 'Offline API'}</span>
        </span>

        <button
          type="button"
          className="btn btn--header-outline btn--sm"
          onClick={onRefreshStatus}
          disabled={isCheckingStatus}
          aria-label="Refresh runtime status"
        >
          <RefreshCw size={12} className={isCheckingStatus ? 'spinner' : ''} aria-hidden="true" />
          <span>Status</span>
        </button>
      </div>
    </header>
  );
}
