import { FolderOpen, RefreshCw, Trash2 } from 'lucide-react';
import type { ReportListResponseData, ReportSummary } from '../../../../shared/types';
import type { WorkspaceErrorNotice } from '../../hooks/useRepoLensWorkspace';
import { formatDuration, formatShortSha, formatTimestamp } from '../../utils/formatting';

interface ReportsHistoryViewProps {
  reportsData: ReportListResponseData | null;
  activeReportId: string | null;
  isLoading: boolean;
  error: WorkspaceErrorNotice | null;
  mutatingReportId: string | null;
  onRefresh: (page?: number) => void;
  onOpenReport: (id: string) => void;
  onDeleteReport: (summary: ReportSummary) => void;
  onReanalyzeReport: (id: string) => void;
}

export function ReportsHistoryView({
  reportsData,
  activeReportId,
  isLoading,
  error,
  mutatingReportId,
  onRefresh,
  onOpenReport,
  onDeleteReport,
  onReanalyzeReport,
}: ReportsHistoryViewProps) {
  return (
    <div className="spec-sheet">
      <div className="spec-sheet-header">
        <div>
          <span className="spec-eyebrow mono">SESSION PERSISTENCE LEDGER</span>
          <h2 className="atlas-page-title">Saved Session Reports</h2>
          <p className="muted" style={{ margin: '0.2rem 0 0' }}>
            Isolated per anonymous browser <code>HttpOnly</code> session cookie (max 20 reports,
            7-day retention). Reanalyzing a GitHub report preserves the previous snapshot.
          </p>
        </div>

        <button
          type="button"
          className="btn btn--sm"
          onClick={() => onRefresh(reportsData?.page ?? 1)}
          disabled={isLoading}
        >
          <RefreshCw size={12} className={isLoading ? 'spinner' : ''} aria-hidden="true" />
          <span>Refresh History</span>
        </button>
      </div>

      {error && (
        <div className="atlas-notice atlas-notice--danger" role="alert">
          <div>
            <strong>{error.title}:</strong> {error.message}
          </div>
          <button type="button" className="btn btn--sm" onClick={() => onRefresh(1)}>
            Retry
          </button>
        </div>
      )}

      {!error && isLoading && !reportsData && (
        <div className="atlas-notice">Loading saved session reports…</div>
      )}

      {!error && reportsData && reportsData.items.length === 0 && (
        <p className="muted" style={{ margin: 0 }}>
          No saved reports exist in this session yet. Analyze a GitHub repository or load the
          7-file sample to record history.
        </p>
      )}

      {reportsData && reportsData.items.length > 0 && (
        <>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Repository</th>
                  <th>Commit</th>
                  <th>Topology / Coverage</th>
                  <th>Analyzed</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {reportsData.items.map((item) => {
                  const isCurrent = item.id === activeReportId;
                  const isBusy = mutatingReportId === item.id;
                  return (
                    <tr key={item.id}>
                      <td>
                        <div className="mono" style={{ fontWeight: 600 }}>
                          {item.repositoryFullName}
                        </div>
                        <div className="history-meta-tags mono">
                          <span>{item.source}</span>
                          {isCurrent && <span className="active-tag">active</span>}
                        </div>
                      </td>
                      <td className="mono">{formatShortSha(item.commitSha)}</td>
                      <td>
                        <div className="mono" style={{ fontSize: '0.76rem' }}>
                          {item.fileCount} files · {item.edgeCount} edges · {item.cycleCount} cycles
                        </div>
                        <div className="muted" style={{ fontSize: '0.72rem' }}>
                          {item.coverageComplete
                            ? 'Complete coverage'
                            : `Partial (${item.analyzedFiles}/${item.supportedSourceFiles})`}
                        </div>
                      </td>
                      <td>
                        <div style={{ fontSize: '0.78rem' }}>{formatTimestamp(item.analyzedAt)}</div>
                        <div className="mono muted" style={{ fontSize: '0.72rem' }}>
                          {formatDuration(item.analysisDurationMs)}
                        </div>
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className="btn btn--sm btn--primary"
                            onClick={() => onOpenReport(item.id)}
                            disabled={isBusy}
                          >
                            <FolderOpen size={12} aria-hidden="true" />
                            <span>Open</span>
                          </button>
                          {item.source === 'github' && (
                            <button
                              type="button"
                              className="btn btn--sm"
                              onClick={() => onReanalyzeReport(item.id)}
                              disabled={isBusy}
                            >
                              <RefreshCw size={12} aria-hidden="true" />
                              <span>Reanalyze</span>
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn--sm btn--danger"
                            onClick={() => onDeleteReport(item)}
                            disabled={isBusy}
                            aria-label={`Delete report ${item.repositoryFullName}`}
                          >
                            <Trash2 size={12} aria-hidden="true" />
                            <span>Delete</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {reportsData.totalPages > 1 && (
            <div className="history-pagination">
              <span className="muted">
                Page {reportsData.page} of {reportsData.totalPages} ({reportsData.total} reports)
              </span>
              <div style={{ display: 'flex', gap: '0.4rem' }}>
                <button
                  type="button"
                  className="btn btn--sm"
                  disabled={reportsData.page <= 1 || isLoading}
                  onClick={() => onRefresh(reportsData.page - 1)}
                >
                  Previous
                </button>
                <button
                  type="button"
                  className="btn btn--sm"
                  disabled={reportsData.page >= reportsData.totalPages || isLoading}
                  onClick={() => onRefresh(reportsData.page + 1)}
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
