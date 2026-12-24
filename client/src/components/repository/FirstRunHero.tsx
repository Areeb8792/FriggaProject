import { Archive, GitBranch, Play, Sparkles } from 'lucide-react';
import type { ReportSummary } from '../../../../shared/types';
import { formatShortSha, formatTimestamp } from '../../utils/formatting';

interface FirstRunHeroProps {
  onLoadDemo: () => void;
  onAnalyzeSuggestedRepo: (url: string) => void;
  isAnalyzing: boolean;
  recentReports: readonly ReportSummary[];
  onOpenReport: (id: string) => void;
}

export function FirstRunHero({
  onLoadDemo,
  onAnalyzeSuggestedRepo,
  isAnalyzing,
  recentReports,
  onOpenReport,
}: FirstRunHeroProps) {
  return (
    <div className="empty-hero">
      <p className="eyebrow">Repository Intelligence Workspace</p>
      <h2 className="hero-title">
        If I modify this file, what other parts of the repository could be affected, and why?
      </h2>
      <p className="hero-copy">
        RepoLens parses JavaScript and TypeScript ASTs in memory without executing repository
        code, resolves module relationships, detects circular dependency witnesses, and computes
        shortest reverse-import change-impact paths with exact line-level evidence.
      </p>

      <div className="hero-actions">
        <button
          type="button"
          className="btn btn--primary"
          onClick={onLoadDemo}
          disabled={isAnalyzing}
        >
          <Sparkles size={15} aria-hidden="true" />
          <span>Open 7-File Sample Demo</span>
        </button>

        <button
          type="button"
          className="btn"
          onClick={() => onAnalyzeSuggestedRepo('https://github.com/Areeb8792/Alg-eCom')}
          disabled={isAnalyzing}
        >
          <Play size={14} aria-hidden="true" />
          <span>Analyze Areeb8792/Alg-eCom</span>
        </button>
      </div>

      <div className="card-grid-2">
        <div className="subcard">
          <h3 className="subcard-title">Supported Analysis Scope</h3>
          <ul className="list-clean muted" style={{ fontSize: '0.8rem' }}>
            <li>
              <strong>Languages:</strong> <code>.ts</code>, <code>.tsx</code>, <code>.js</code>,{' '}
              <code>.jsx</code> (plus <code>.mts</code>/<code>.cts</code>/<code>.mjs</code>/<code>.cjs</code> AST parsing)
            </li>
            <li>
              <strong>Syntax traced:</strong> static <code>import</code>, <code>import type</code>,{' '}
              re-exports, and literal TypeScript <code>import(&apos;./mod&apos;)</code> types
            </li>
            <li>
              <strong>Safety bounds:</strong> public GitHub repos up to <code>30</code> source
              files, <code>128 KiB</code>/file, <code>1 MiB</code> total, pinned to one commit SHA
            </li>
          </ul>
        </div>

        <div className="subcard">
          <h3 className="subcard-title">
            <span>Recent Saved Reports</span>
            <Archive size={14} color="#9CA6B9" aria-hidden="true" />
          </h3>
          {recentReports.length === 0 ? (
            <p className="muted" style={{ fontSize: '0.8rem', margin: 0 }}>
              No saved reports yet for this browser session. Load the 7-file sample or analyze a
              public GitHub repository above.
            </p>
          ) : (
            <ul className="list-clean">
              {recentReports.slice(0, 4).map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className="evidence-card clickable-row"
                    onClick={() => onOpenReport(item.id)}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.4rem' }}>
                      <span className="mono" style={{ fontSize: '0.77rem', fontWeight: 600 }}>
                        <GitBranch size={12} style={{ marginRight: '0.25rem' }} />
                        {item.repositoryFullName}
                      </span>
                      <span className="pill">{formatShortSha(item.commitSha)}</span>
                    </div>
                    <span className="muted" style={{ fontSize: '0.72rem' }}>
                      {item.fileCount} files · {item.edgeCount} edges · {item.cycleCount} cycles ·{' '}
                      {formatTimestamp(item.analyzedAt)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
