import { Play, Sparkles } from 'lucide-react';
import type { AuthSessionResponse, ReportSummary } from '../../../../shared/types';
import { formatShortSha, formatTimestamp } from '../../utils/formatting';

interface FirstRunHeroProps {
  onLoadDemo: () => void;
  onAnalyzeSuggestedRepo: (url: string) => void;
  isAnalyzing: boolean;
  authSession: AuthSessionResponse | null;
  recentReports: readonly ReportSummary[];
  onOpenReport: (id: string) => void;
}

export function FirstRunHero({
  onLoadDemo,
  onAnalyzeSuggestedRepo,
  isAnalyzing,
  authSession,
  recentReports,
  onOpenReport,
}: FirstRunHeroProps) {
  return (
    <div className="spec-sheet first-run-sheet">
      <div className="first-run-lead">
        <span className="spec-eyebrow mono">ARCHITECTURE ATLAS · STATIC ANALYSIS INSTRUMENT</span>
        <h2 className="first-run-title">
          If you modify a module, which files in the repository are statically affected, and why?
        </h2>
        <p className="first-run-copy">
          RepoLens parses TypeScript and JavaScript ASTs in memory without executing repository
          code, maps module resolution boundaries, verifies closed circular dependencies, and
          computes shortest reverse-BFS impact paths with exact source locations.
        </p>

        <div className="hero-actions">
          <button
            type="button"
            className="btn btn--primary"
            onClick={onLoadDemo}
            disabled={isAnalyzing}
          >
            <Sparkles size={14} aria-hidden="true" />
            <span>Open 7-File Sample Demo</span>
          </button>

          <button
            type="button"
            className="btn"
            onClick={() => onAnalyzeSuggestedRepo('https://github.com/Areeb8792/Alg-eCom')}
            disabled={isAnalyzing}
          >
            <Play size={13} aria-hidden="true" />
            <span>Analyze Areeb8792/Alg-eCom</span>
          </button>
        </div>
      </div>

      <div className="spec-columns">
        <section className="spec-block">
          <h3 className="atlas-subheading">Supported Analysis Scope</h3>
          <ul className="list-tight muted" style={{ fontSize: '0.8rem' }}>
            <li>
              <strong>Languages:</strong> <code>.ts</code>, <code>.tsx</code>, <code>.js</code>,{' '}
              <code>.jsx</code> (plus AST support for <code>.mts</code>, <code>.cts</code>,{' '}
              <code>.mjs</code>, <code>.cjs</code>)
            </li>
            <li>
              <strong>Syntax traced:</strong> static <code>import</code>, <code>import type</code>,{' '}
              re-exports, and literal TypeScript <code>import(&apos;./mod&apos;)</code> types
            </li>
            <li>
              <strong>Bounded ingestion:</strong> public GitHub repositories capped at <code>30</code>{' '}
              files, <code>128 KiB</code>/file, <code>1 MiB</code> total per commit SHA
            </li>
          </ul>
        </section>

        <section className="spec-block">
          <h3 className="atlas-subheading">
            {authSession?.authenticated && authSession.user
              ? `Recent Account Reports (@${authSession.user.login})`
              : 'Recent Saved Reports'}
          </h3>
          {recentReports.length === 0 ? (
            <p className="muted" style={{ fontSize: '0.8rem', margin: 0 }}>
              {authSession?.authenticated && authSession.user
                ? 'No saved reports exist on your GitHub account yet. Analyze a public GitHub URL above or load the 7-file sample.'
                : 'No saved reports yet in this browser session. Enter a public GitHub URL above or load the 7-file sample.'}
            </p>
          ) : (
            <ul className="inspector-list">
              {recentReports.slice(0, 5).map((item) => (
                <li key={item.id} className="inspector-list-item">
                  <button
                    type="button"
                    className="inspector-row-btn"
                    onClick={() => onOpenReport(item.id)}
                  >
                    <span className="mono inspector-row-path">{item.repositoryFullName}</span>
                    <span className="mono muted" style={{ fontSize: '0.72rem' }}>
                      {item.fileCount}f · {formatShortSha(item.commitSha)} ·{' '}
                      {formatTimestamp(item.analyzedAt)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
