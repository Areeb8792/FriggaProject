import {
  AlertTriangle,
  Archive,
  FolderTree,
  GitCommit,
  LayoutDashboard,
  Network,
  RefreshCw,
  Zap,
} from 'lucide-react';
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
    icon: typeof LayoutDashboard;
    count?: number | null;
    warn?: boolean;
  }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    {
      id: 'dependencies',
      label: 'Dependencies',
      icon: Network,
      count: report ? report.analysis.edges.length : null,
    },
    { id: 'impact', label: 'Change Impact', icon: Zap },
    {
      id: 'cycles',
      label: 'Circular Dependencies',
      icon: RefreshCw,
      count: report ? cycleCount : null,
      warn: cycleCount > 0,
    },
    {
      id: 'diagnostics',
      label: 'Diagnostics',
      icon: AlertTriangle,
      count: report ? diagnosticCount : null,
    },
    {
      id: 'reports',
      label: 'Saved Reports',
      icon: Archive,
      count: savedReportsTotal,
    },
  ];

  return (
    <>
      <div className="workspace-subbar">
        <nav className="nav-tabs" aria-label="Workspace views">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                className={`nav-tab ${isActive ? 'nav-tab--active' : ''}`}
                onClick={() => onSelectTab(tab.id)}
                aria-current={isActive ? 'page' : undefined}
              >
                <Icon size={14} aria-hidden="true" />
                <span>{tab.label}</span>
                {tab.count !== undefined && tab.count !== null && (
                  <span className={`tab-count ${tab.warn ? 'tab-count--warn' : ''}`}>
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {report && (
          <div className="subbar-repo-meta">
            <span className="mono">{report.repository.fullName}</span>
            <span className="pill">
              <GitCommit size={12} aria-hidden="true" />
              <span className="mono">{formatShortSha(report.repository.commitSha)}</span>
            </span>
            <span className={`pill ${report.saved ? 'pill--ok' : 'pill--warn'}`}>
              {report.saved ? 'Saved' : 'Transient'}
            </span>
          </div>
        )}
      </div>

      <div className="mobile-pane-switcher" role="group" aria-label="Responsive workspace panes">
        <button
          type="button"
          className={`btn btn--sm mobile-pane-btn ${mobilePane === 'explorer' ? 'btn--primary' : ''}`}
          onClick={() => onSelectMobilePane('explorer')}
        >
          <FolderTree size={13} aria-hidden="true" />
          <span>Files</span>
        </button>
        <button
          type="button"
          className={`btn btn--sm mobile-pane-btn ${mobilePane === 'workspace' ? 'btn--primary' : ''}`}
          onClick={() => onSelectMobilePane('workspace')}
        >
          <Network size={13} aria-hidden="true" />
          <span>Workspace</span>
        </button>
        <button
          type="button"
          className={`btn btn--sm mobile-pane-btn ${mobilePane === 'inspector' ? 'btn--primary' : ''}`}
          onClick={() => onSelectMobilePane('inspector')}
        >
          <Zap size={13} aria-hidden="true" />
          <span>Details</span>
        </button>
      </div>
    </>
  );
}
