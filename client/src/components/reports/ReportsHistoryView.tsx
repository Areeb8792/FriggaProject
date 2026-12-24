import { FolderOpen, GitCommit, RefreshCw, Trash2 } from 'lucide-react';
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
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
      <div className="subcard">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '0.5rem',
            flexWrap: 'wrap',
          }}
        >
          <div>
            <h3 className="subcard-title" style={{ marginBottom: '0.2rem' }}>
              Saved Session Reports
            </h3>
            <p className="muted" style={{ margin: 0 }}>
              Reports are isolated to your browser&apos;s anonymous HttpOnly session cookie (max
              20 reports, 7-day retention). Reanalyzing a GitHub report preserves its original
              snapshot.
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
      </div>

      {error && (
        <div className="banner banner--error" role="alert">
          <div>
            <strong>{error.title}:</strong> {error.message}
          </div>
          <button type="button" className="btn btn--sm" onClick={() => onRefresh(1)}>
            Retry
          </button>
        </div>
      )}

      {!error && isLoading && !reportsData && (
        <div className="banner banner--loading">Loading saved session reports…</div>
      )}

      {!error && reportsData && reportsData.items.length === 0 && (
        <div className="subcard">
          <p className="muted" style={{ margin: 0 }}>
            No saved reports exist in this session yet. Analyze a GitHub repository or save the
            7-file demo to build your history.
          </p>
        </div>
      )}

      {reportsData && reportsData.items.length > 0 && (
        <div className="subcard">
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Repository</th>
                  <th>Commit</th>
                  <th>Graph / Coverage</th>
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
                        <div style={{ display: 'flex', gap: '0.35rem', marginTop: '0.25rem' }}>
                          <span className={`pill ${item.source === 'github' ? 'pill--accent' : 'pill--ok'}`}>
                            {item.source}
                          </span>
                          {isCurrent && <span className="pill pill--accent">Active</span>}
                        </div>
                      </td>
                      <td className="mono">
                        <GitCommit size={12} style={{ marginRight: '0.25rem' }} aria-hidden="true" />
                        {formatShortSha(item.commitSha)}
                      </td>
                      <td>
                        <div>
                          {item.fileCount} files · {item.edgeCount} edges · {item.cycleCount} cycles
                        </div>
                        <div className="muted" style={{ fontSize: '0.73rem' }}>
                          {item.coverageComplete
                            ? 'Complete coverage'
                            : `Partial (${item.analyzedFiles}/${item.supportedSourceFiles})`}
                        </div>
                      </td>
                      <td>
                        <div>{formatTimestamp(item.analyzedAt)}</div>
                        <div className="muted" style={{ fontSize: '0.73rem' }}>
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
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginTop: '0.75rem',
              }}
            >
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
        </div>
      )}
    </div>
  );
}
