import { AlertTriangle, CheckCircle2, Clock, ExternalLink, GitBranch, GitCommit } from 'lucide-react';
import type { ReportDetail } from '../../../../shared/types';
import {
  computeLanguageBreakdown,
  formatDuration,
  formatShortSha,
  formatTimestamp,
} from '../../utils/formatting';

interface OverviewViewProps {
  report: ReportDetail;
  onOpenDependencies: () => void;
  onOpenDiagnostics: () => void;
}

export function OverviewView({
  report,
  onOpenDependencies,
  onOpenDiagnostics,
}: OverviewViewProps) {
  const { repository, analysis, coverage } = report;
  const languages = computeLanguageBreakdown(analysis.nodes);
  const issueTotal =
    analysis.unresolvedImports.length +
    analysis.ambiguousImports.length +
    analysis.parseFailures.length +
    analysis.rootEscapeImports.length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
      <div className="summary-grid">
        <div className="metric-card">
          <div className="metric-label">Analyzed Files</div>
          <div className="metric-value">{analysis.stats.fileCount}</div>
          <div className="metric-sub">
            of {coverage.supportedSourceFiles} supported source files
          </div>
        </div>
        <div className="metric-card">
          <div className="metric-label">Dependency Edges</div>
          <div className="metric-value">{analysis.stats.edgeCount}</div>
          <div className="metric-sub">Static import &amp; re-export pairs</div>
        </div>
        <div className="metric-card">
          <div className="metric-label">Circular Dependencies</div>
          <div
            className="metric-value"
            style={{ color: analysis.stats.cycleCount > 0 ? 'var(--amber-text)' : 'var(--teal)' }}
          >
            {analysis.stats.cycleCount}
          </div>
          <div className="metric-sub">Verified contiguous cycle witnesses</div>
        </div>
        <div className="metric-card">
          <div className="metric-label">Issues / External</div>
          <div className="metric-value">
            {issueTotal} / {analysis.stats.externalCount}
          </div>
          <div className="metric-sub">
            {analysis.unresolvedImports.length} unresolved · {analysis.parseFailures.length} parse
          </div>
        </div>
      </div>

      <div className="card-grid-2">
        <section className="subcard" aria-labelledby="overview-repo-heading">
          <h3 id="overview-repo-heading" className="subcard-title">
            <span>Repository Metadata</span>
            <span className={`pill ${report.source === 'github' ? 'pill--accent' : 'pill--ok'}`}>
              {report.source === 'github' ? 'GitHub' : 'Built-in Demo'}
            </span>
          </h3>

          <dl className="dl-grid">
            <dt>Repository</dt>
            <dd className="mono">{repository.fullName}</dd>
            <dt>Owner / Name</dt>
            <dd className="mono">
              {repository.owner} / {repository.name}
            </dd>
            <dt>Default Branch</dt>
            <dd className="mono">
              <GitBranch size={12} style={{ marginRight: '0.25rem' }} aria-hidden="true" />
              {repository.defaultBranch}
            </dd>
            <dt>Commit SHA</dt>
            <dd className="mono" title={repository.commitSha}>
              <GitCommit size={12} style={{ marginRight: '0.25rem' }} aria-hidden="true" />
              {formatShortSha(repository.commitSha)} ({repository.commitSha})
            </dd>
            {repository.primaryLanguage && (
              <>
                <dt>Primary Language</dt>
                <dd>{repository.primaryLanguage}</dd>
              </>
            )}
            <dt>Analyzed At</dt>
            <dd>
              <Clock size={12} style={{ marginRight: '0.25rem' }} aria-hidden="true" />
              {formatTimestamp(report.analyzedAt)} ({formatDuration(report.analysisDurationMs)})
            </dd>
            <dt>Persistence</dt>
            <dd>
              {report.saved
                ? 'Saved to current browser session in MongoDB'
                : 'Transient in-memory session result (not saved)'}
            </dd>
          </dl>

          {report.source === 'github' && (
            <div style={{ marginTop: '0.75rem', display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              <a
                className="btn btn--sm"
                href={repository.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                <ExternalLink size={12} aria-hidden="true" />
                <span>Open on GitHub</span>
              </a>
              <button type="button" className="btn btn--sm" onClick={onOpenDependencies}>
                Explore Graph
              </button>
            </div>
          )}
        </section>

        <section className="subcard" aria-labelledby="overview-coverage-heading">
          <h3 id="overview-coverage-heading" className="subcard-title">
            <span>Analysis Coverage</span>
            <span className={`pill ${coverage.complete ? 'pill--ok' : 'pill--warn'}`}>
              {coverage.complete ? (
                <>
                  <CheckCircle2 size={11} aria-hidden="true" /> Complete
                </>
              ) : (
                <>
                  <AlertTriangle size={11} aria-hidden="true" /> Partial Subset
                </>
              )}
            </span>
          </h3>

          <p className="muted" style={{ marginTop: 0 }}>
            <strong>{coverage.analyzedFiles}</strong> of{' '}
            <strong>{coverage.supportedSourceFiles}</strong> supported source files analyzed
            {coverage.skippedFiles > 0
              ? ` (${coverage.skippedFiles} skipped within safety limits).`
              : '.'}
          </p>

          {!coverage.complete && (
            <div className="banner banner--warn" style={{ marginBottom: '0.65rem' }}>
              <div>
                <div>{coverage.partialReason ?? 'Repository exceeded configured ingestion limits.'}</div>
                <div style={{ marginTop: '0.25rem', fontSize: '0.75rem' }}>
                  Unresolved imports in this report may point to files outside the analyzed subset.
                </div>
              </div>
            </div>
          )}

          <dl className="dl-grid">
            <dt>Git Tree Entries</dt>
            <dd>{coverage.totalTreeEntries}</dd>
            <dt>Supported Files</dt>
            <dd>{coverage.supportedSourceFiles}</dd>
            <dt>Excluded Paths</dt>
            <dd>{coverage.skippedByReason.excludedPath}</dd>
            <dt>File Cap Skips</dt>
            <dd>{coverage.skippedByReason.fileCountLimit}</dd>
            <dt>Oversized / Budget</dt>
            <dd>
              {coverage.skippedByReason.oversizedFile + coverage.skippedByReason.totalBytesBudget}
            </dd>
            {coverage.limitReached.length > 0 && (
              <>
                <dt>Limits Reached</dt>
                <dd className="mono">{coverage.limitReached.join(', ')}</dd>
              </>
            )}
          </dl>
        </section>
      </div>

      <section className="subcard" aria-labelledby="overview-languages-heading">
        <h3 id="overview-languages-heading" className="subcard-title">
          <span>Analyzed File Language Distribution</span>
          <button type="button" className="btn btn--sm" onClick={onOpenDiagnostics}>
            View Diagnostics ({issueTotal + analysis.unsupportedForms.length})
          </button>
        </h3>
        {languages.length === 0 ? (
          <p className="muted">No source files in this report.</p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
            {languages.map((item) => (
              <div key={item.language}>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    fontSize: '0.79rem',
                  }}
                >
                  <span>{item.label}</span>
                  <span className="mono muted">
                    {item.count} files ({item.percentage}%)
                  </span>
                </div>
                <div className="progress-track">
                  <div className="progress-fill" style={{ width: `${item.percentage}%` }} />
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
