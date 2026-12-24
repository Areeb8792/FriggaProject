import { GitBranch, Loader2, Play, RefreshCw, Sparkles, X } from 'lucide-react';
import type { FormEvent } from 'react';
import type { ServiceStatusSnapshot } from '../../api/status';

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
}: TopBarProps) {
  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!isAnalyzing) {
      onAnalyzeSubmit();
    }
  };

  const apiOk = Boolean(statusSnapshot?.health && !statusSnapshot.error);
  const dbReady = statusSnapshot?.ready?.status === 'ready';
  const dbLabel = !statusSnapshot
    ? 'DB: checking'
    : statusSnapshot.ready
      ? `DB: ${statusSnapshot.ready.database.state}`
      : 'DB: offline';

  return (
    <header className="topbar">
      <div className="brand">
        <span className="brand-mark" aria-hidden="true">
          <GitBranch size={17} />
        </span>
        <div>
          <h1 className="brand-title">RepoLens</h1>
          <p className="brand-subtitle">Static architecture &amp; change-impact workspace</p>
        </div>
      </div>

      <form className="repo-form" onSubmit={handleSubmit} noValidate aria-label="Analyze repository">
        <div className="repo-input-wrap">
          <GitBranch className="repo-input-icon" size={14} aria-hidden="true" />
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

        <button type="submit" className="btn btn--primary" disabled={isAnalyzing}>
          {isAnalyzing ? <Loader2 size={14} className="spinner" aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}
          <span>{isAnalyzing ? 'Analyzing…' : 'Analyze'}</span>
        </button>

        <button
          type="button"
          className="btn btn--subtle"
          onClick={onLoadDemo}
          disabled={isAnalyzing}
        >
          <Sparkles size={14} aria-hidden="true" />
          <span>Demo</span>
        </button>

        {isAnalyzing && (
          <button
            type="button"
            className="btn btn--danger"
            onClick={onCancelAnalysis}
            title={`Cancel ${analyzingLabel ?? 'analysis'}`}
          >
            <X size={14} aria-hidden="true" />
            <span>Cancel</span>
          </button>
        )}
      </form>

      <div className="topbar-status" aria-live="polite">
        <span className={`pill ${statusSnapshot ? (apiOk ? 'pill--ok' : 'pill--error') : ''}`}>
          {!statusSnapshot ? 'API: checking' : apiOk ? 'API: online' : 'API: offline'}
        </span>
        <span className={`pill ${statusSnapshot ? (dbReady ? 'pill--ok' : 'pill--warn') : ''}`}>
          {dbLabel}
        </span>
        <button
          type="button"
          className="btn btn--sm"
          onClick={onRefreshStatus}
          disabled={isCheckingStatus}
          aria-label="Refresh runtime status"
        >
          <RefreshCw size={13} className={isCheckingStatus ? 'spinner' : ''} aria-hidden="true" />
          <span>Status</span>
        </button>
      </div>
    </header>
  );
}
