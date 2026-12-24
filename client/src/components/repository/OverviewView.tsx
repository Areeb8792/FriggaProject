import { AlertTriangle, CheckCircle2, ExternalLink } from 'lucide-react';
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
    <div className="spec-sheet">
      <div className="spec-sheet-header">
        <div>
          <span className="spec-eyebrow mono">ARCHITECTURAL SPECIFICATION SHEET</span>
          <h2 className="atlas-page-title mono">{repository.fullName}</h2>
        </div>

        <div className="spec-header-actions">
          <button type="button" className="btn btn--primary" onClick={onOpenDependencies}>
            Open Topology
          </button>
          <button type="button" className="btn" onClick={onOpenDiagnostics}>
            Diagnostics ({issueTotal + analysis.unsupportedForms.length})
          </button>
          {report.source === 'github' && (
            <a
              className="btn"
              href={repository.url}
              target="_blank"
              rel="noopener noreferrer"
            >
              <ExternalLink size={12} aria-hidden="true" />
              <span>GitHub</span>
            </a>
          )}
        </div>
      </div>

      {!coverage.complete && (
        <div className="atlas-notice atlas-notice--warn">
          <AlertTriangle size={14} aria-hidden="true" />
          <div>
            <div>
              {coverage.partialReason ??
                `Partial coverage (${coverage.analyzedFiles} of ${coverage.supportedSourceFiles} supported files analyzed).`}
            </div>
            <div style={{ fontSize: '0.75rem', marginTop: '0.15rem' }}>
              Unresolved relative imports may reference files outside the analyzed subset.
            </div>
          </div>
        </div>
      )}

      <div className="spec-summary-strip mono" aria-label="Snapshot index counters">
        <div className="spec-summary-cell">
          <span className="spec-cell-label">FILES ANALYZED</span>
          <strong className="spec-cell-val">
            {analysis.stats.fileCount} / {coverage.supportedSourceFiles}
          </strong>
        </div>
        <div className="spec-summary-cell">
          <span className="spec-cell-label">DEPENDENCY EDGES</span>
          <strong className="spec-cell-val">{analysis.stats.edgeCount}</strong>
        </div>
        <div className="spec-summary-cell">
          <span className="spec-cell-label">CYCLE WITNESSES</span>
          <strong
            className={`spec-cell-val ${analysis.stats.cycleCount > 0 ? 'meta-copper' : ''}`}
          >
            {analysis.stats.cycleCount}
          </strong>
        </div>
        <div className="spec-summary-cell">
          <span className="spec-cell-label">ISSUES / EXTERNAL</span>
          <strong className="spec-cell-val">
            {issueTotal} / {analysis.stats.externalCount}
          </strong>
        </div>
      </div>

      <div className="spec-columns">
        <section className="spec-block" aria-labelledby="overview-repo-heading">
          <h3 id="overview-repo-heading" className="atlas-subheading">
            Repository Provenance
          </h3>
          <dl className="spec-dl">
            <dt>Origin Source</dt>
            <dd className="mono">{report.source === 'github' ? 'Public GitHub API' : 'Built-in 7-File Sample'}</dd>
            <dt>Owner / Repository</dt>
            <dd className="mono">
              {repository.owner} / {repository.name}
            </dd>
            <dt>Default Branch</dt>
            <dd className="mono">{repository.defaultBranch}</dd>
            <dt>Pinned Commit SHA</dt>
            <dd className="mono" title={repository.commitSha}>
              {formatShortSha(repository.commitSha)} ({repository.commitSha})
            </dd>
            {repository.primaryLanguage && (
              <>
                <dt>Primary Language</dt>
                <dd>{repository.primaryLanguage}</dd>
              </>
            )}
            <dt>Analyzed Timestamp</dt>
            <dd className="mono">
              {formatTimestamp(report.analyzedAt)} ({formatDuration(report.analysisDurationMs)})
            </dd>
            <dt>Persistence</dt>
            <dd>
              {report.saved
                ? 'Saved to current browser session in MongoDB'
                : 'Transient in-memory session result (not saved)'}
            </dd>
          </dl>
        </section>

        <section className="spec-block" aria-labelledby="overview-coverage-heading">
          <div className="section-header-inline">
            <h3 id="overview-coverage-heading" className="atlas-subheading">
              Coverage &amp; Ingestion Bounds
            </h3>
            <span className={`inline-status ${coverage.complete ? 'inline-status--ok' : 'inline-status--copper'}`}>
              {coverage.complete ? (
                <>
                  <CheckCircle2 size={12} aria-hidden="true" /> Complete
                </>
              ) : (
                <>
                  <AlertTriangle size={12} aria-hidden="true" /> Partial Subset
                </>
              )}
            </span>
          </div>

          <dl className="spec-dl">
            <dt>Supported Files Analyzed</dt>
            <dd className="mono">
              {coverage.analyzedFiles} of {coverage.supportedSourceFiles} ({coverage.skippedFiles}{' '}
              skipped)
            </dd>
            <dt>Git Tree Entries</dt>
            <dd className="mono">{coverage.totalTreeEntries}</dd>
            <dt>Excluded Paths</dt>
            <dd className="mono">{coverage.skippedByReason.excludedPath}</dd>
            <dt>File Count Cap Skips</dt>
            <dd className="mono">{coverage.skippedByReason.fileCountLimit}</dd>
            <dt>Oversized / Byte Budget</dt>
            <dd className="mono">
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

      <section className="spec-block" aria-labelledby="overview-languages-heading">
        <h3 id="overview-languages-heading" className="atlas-subheading">
          Analyzed Language Distribution
        </h3>
        {languages.length === 0 ? (
          <p className="muted">No source files in this report.</p>
        ) : (
          <div className="lang-dist-list">
            {languages.map((item) => (
              <div key={item.language} className="lang-dist-row">
                <div className="lang-dist-meta">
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
