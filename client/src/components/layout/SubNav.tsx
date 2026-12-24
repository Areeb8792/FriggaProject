import type { ReportDetail } from '../../../../shared/types';
import type { MobilePane, WorkspaceTab } from '../../hooks/useRepoLensWorkspace';
import { formatShortSha } from '../../utils/formatting';

interface SubNavProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  mobilePane: MobilePane;
  onSelectMobilePane: (pane: MobilePane) => void;
  report: ReportDetail | null;
  diagnosticCount: number;
  savedReportsTotal: number | null;
}

export function SubNav({
  activeTab,
  onSelectTab,
  mobilePane,
  onSelectMobilePane,
  report,
  diagnosticCount,
  savedReportsTotal,
}: SubNavProps) {
  const cycleCount = report?.analysis.cycles.length ?? 0;

  const tabs: Array<{
    id: WorkspaceTab;
    label: string;
    count?: number | null;
    warn?: boolean;
  }> = [
    { id: 'overview', label: 'Overview' },
    { id: 'dependencies', label: 'Topology', count: report ? report.analysis.edges.length : null },
    { id: 'impact', label: 'Impact' },
    { id: 'cycles', label: 'Cycles', count: report ? cycleCount : null, warn: cycleCount > 0 },
    { id: 'diagnostics', label: 'Diagnostics', count: report ? diagnosticCount : null },
    { id: 'reports', label: 'History', count: savedReportsTotal },
  ];

  return (
    <>
      <div className="workspace-subbar">
        <nav className="nav-tabs" aria-label="Workspace views">
          {tabs.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                className={`nav-tab ${isActive ? 'nav-tab--active' : ''}`}
                onClick={() => onSelectTab(tab.id)}
                aria-current={isActive ? 'page' : undefined}
              >
                <span>{tab.label}</span>
                {tab.count !== undefined && tab.count !== null && (
                  <span className={`nav-tab-count ${tab.warn ? 'nav-tab-count--warn' : ''}`}>
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {report && (
          <div className="subbar-repo-meta mono" aria-label="Repository telemetry summary">
            <span>{report.analysis.stats.fileCount} FILES</span>
            <span className="meta-sep" aria-hidden="true">
              /
            </span>
            <span>{report.analysis.stats.edgeCount} EDGES</span>
            <span className="meta-sep" aria-hidden="true">
              /
            </span>
            <span className={cycleCount > 0 ? 'meta-copper' : undefined}>
              {cycleCount} {cycleCount === 1 ? 'CYCLE' : 'CYCLES'}
            </span>
            <span className="meta-sep" aria-hidden="true">
              ·
            </span>
            <span title={report.repository.commitSha}>{formatShortSha(report.repository.commitSha)}</span>
            <span className="meta-sep" aria-hidden="true">
              ·
            </span>
            <span>{report.saved ? 'SAVED' : 'TRANSIENT'}</span>
          </div>
        )}
      </div>

      <div className="mobile-pane-switcher" role="group" aria-label="Responsive workspace panes">
        <button
          type="button"
          className={`mobile-pane-btn ${mobilePane === 'explorer' ? 'mobile-pane-btn--active' : ''}`}
          onClick={() => onSelectMobilePane('explorer')}
        >
          Files
        </button>
        <button
          type="button"
          className={`mobile-pane-btn ${mobilePane === 'workspace' ? 'mobile-pane-btn--active' : ''}`}
          onClick={() => onSelectMobilePane('workspace')}
        >
          Workspace
        </button>
        <button
          type="button"
          className={`mobile-pane-btn ${mobilePane === 'inspector' ? 'mobile-pane-btn--active' : ''}`}
          onClick={() => onSelectMobilePane('inspector')}
        >
          Details
        </button>
      </div>
    </>
  );
}
