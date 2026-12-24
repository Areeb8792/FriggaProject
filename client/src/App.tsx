import { AlertTriangle, CheckCircle2, Loader2, X } from 'lucide-react';
import { DiagnosticsView } from './components/diagnostics/DiagnosticsView';
import { CyclesView } from './components/diagnostics/CyclesView';
import { FileExplorer } from './components/explorer/FileExplorer';
import { DependencyGraphView } from './components/graph/DependencyGraphView';
import { ImpactView } from './components/impact/ImpactView';
import { SelectedFileInspector } from './components/layout/SelectedFileInspector';
import { StatusBar } from './components/layout/StatusBar';
import { SubNav } from './components/layout/SubNav';
import { TopBar } from './components/layout/TopBar';
import { ReportsHistoryView } from './components/reports/ReportsHistoryView';
import { FirstRunHero } from './components/repository/FirstRunHero';
import { OverviewView } from './components/repository/OverviewView';
import { useRepoLensWorkspace } from './hooks/useRepoLensWorkspace';

export function App() {
  const ws = useRepoLensWorkspace();
  const { report } = ws;

  const renderMainContent = () => {
    if (ws.activeTab === 'reports') {
      return (
        <ReportsHistoryView
          reportsData={ws.reportsData}
          authSession={ws.authSession}
          activeReportId={report?.id ?? null}
          isLoading={ws.isLoadingReports}
          error={ws.reportsError}
          mutatingReportId={ws.mutatingReportId}
          onRefresh={(page) => void ws.refreshHistory(page)}
          onOpenReport={(id) => void ws.openSavedReport(id)}
          onDeleteReport={(summary) => void ws.handleDeleteReport(summary)}
          onReanalyzeReport={(id) => void ws.handleReanalyzeReport(id)}
        />
      );
    }

    if (!report) {
      return (
        <FirstRunHero
          onLoadDemo={() => void ws.runSampleAnalysis()}
          onAnalyzeSuggestedRepo={(url) => {
            ws.setRepoInput(url);
            void ws.runGitHubAnalysis(url);
          }}
          isAnalyzing={ws.isAnalyzing}
          authSession={ws.authSession}
          recentReports={ws.reportsData?.items ?? []}
          onOpenReport={(id) => void ws.openSavedReport(id)}
        />
      );
    }

    switch (ws.activeTab) {
      case 'overview':
        return (
          <OverviewView
            report={report}
            onOpenDependencies={() => {
              ws.setGraphLayoutMode('topology');
              ws.setActiveTab('dependencies');
            }}
            onOpenDiagnostics={() => ws.setActiveTab('diagnostics')}
          />
        );

      case 'dependencies':
        return (
          <DependencyGraphView
            reportId={report.id}
            analysis={report.analysis}
            coverageComplete={report.coverage.complete}
            selectedFile={ws.selectedFile}
            selectedEdgeId={ws.selectedEdgeId}
            impact={ws.impact}
            highlightedImpactFile={ws.highlightedImpactFile}
            selectedCycleIndex={ws.selectedCycleIndex}
            filterMode={ws.graphFilterMode}
            layoutMode={ws.graphLayoutMode}
            showAllEdgeLabels={ws.showAllEdgeLabels}
            onSelectFile={(filePath) => {
              ws.selectFile(filePath);
            }}
            onSelectEdge={(edgeId) => ws.setSelectedEdgeId(edgeId)}
            onFilterModeChange={(mode) => ws.setGraphFilterMode(mode)}
            onLayoutModeChange={(mode) => ws.setGraphLayoutMode(mode)}
            onToggleShowAllLabels={() => ws.setShowAllEdgeLabels((prev) => !prev)}
            onClearHighlights={() => {
              ws.setHighlightedImpactFile(null);
              ws.setSelectedCycleIndex(null);
              ws.setSelectedEdgeId(null);
            }}
          />
        );

      case 'impact':
        return (
          <ImpactView
            reportId={report.id}
            analysis={report.analysis}
            coverageComplete={report.coverage.complete}
            selectedFile={ws.selectedFile}
            selectedEdgeId={ws.selectedEdgeId}
            impact={ws.impact}
            isLoading={ws.isLoadingImpact}
            error={ws.impactError}
            highlightedImpactFile={ws.highlightedImpactFile}
            selectedCycleIndex={ws.selectedCycleIndex}
            filterMode={ws.graphFilterMode}
            layoutMode={ws.graphLayoutMode}
            showAllEdgeLabels={ws.showAllEdgeLabels}
            onSelectEdge={(edgeId) => ws.setSelectedEdgeId(edgeId)}
            onFilterModeChange={(mode) => ws.setGraphFilterMode(mode)}
            onLayoutModeChange={(mode) => ws.setGraphLayoutMode(mode)}
            onToggleShowAllLabels={() => ws.setShowAllEdgeLabels((prev) => !prev)}
            onClearHighlights={() => {
              ws.setHighlightedImpactFile(null);
              ws.setSelectedCycleIndex(null);
              ws.setSelectedEdgeId(null);
            }}
            onHighlightImpactFile={(filePath) => ws.setHighlightedImpactFile(filePath)}
            onInspectInGraph={(filePath) => {
              ws.setHighlightedImpactFile(filePath);
              ws.setSelectedCycleIndex(null);
            }}
            onSelectTargetFile={(filePath) => ws.selectFile(filePath)}
          />
        );

      case 'cycles':
        return (
          <CyclesView
            cycles={report.analysis.cycles}
            selectedCycleIndex={ws.selectedCycleIndex}
            onSelectCycle={(index) => ws.setSelectedCycleIndex(index)}
            onHighlightCycleInGraph={(index) => {
              ws.setSelectedCycleIndex(index);
              ws.setHighlightedImpactFile(null);
              ws.setGraphFilterMode('cycles');
              ws.setGraphLayoutMode('topology');
              ws.setActiveTab('dependencies');
            }}
          />
        );

      case 'diagnostics':
        return (
          <DiagnosticsView
            analysis={report.analysis}
            coverage={report.coverage}
            onSelectFile={(filePath) => {
              ws.selectFile(filePath);
              ws.setActiveTab('impact');
            }}
          />
        );
    }
  };

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        Skip to main workspace
      </a>

      <TopBar
        repoInput={ws.repoInput}
        onRepoInputChange={(value) => {
          ws.setRepoInput(value);
          if (ws.validationError) ws.setValidationError(null);
        }}
        onAnalyzeSubmit={() => void ws.runGitHubAnalysis()}
        onLoadDemo={() => void ws.runSampleAnalysis()}
        onCancelAnalysis={ws.cancelOngoingAnalysis}
        isAnalyzing={ws.isAnalyzing}
        analyzingLabel={ws.analyzingLabel}
        validationError={ws.validationError}
        statusSnapshot={ws.statusSnapshot}
        isCheckingStatus={ws.isCheckingStatus}
        onRefreshStatus={() => void ws.loadStatus()}
        authSession={ws.authSession}
        isCheckingAuth={ws.isCheckingAuth}
        isRedirectingToGitHub={ws.isRedirectingToGitHub}
        isLoggingOut={ws.isLoggingOut}
        savedReportsTotal={ws.reportsData?.total ?? null}
        onStartGitHubSignIn={ws.startGitHubSignIn}
        onSignOut={() => void ws.signOut()}
        onRetryAuth={() => void ws.loadAuthSession()}
        onOpenReports={() => {
          ws.setActiveTab('reports');
          ws.setMobilePane('workspace');
        }}
      />

      <SubNav
        activeTab={ws.activeTab}
        onSelectTab={(tab) => {
          if (tab === 'dependencies') {
            ws.setGraphLayoutMode('topology');
          } else if (tab === 'impact') {
            ws.setGraphLayoutMode('atlas');
          }
          ws.setActiveTab(tab);
        }}
        mobilePane={ws.mobilePane}
        onSelectMobilePane={ws.setMobilePane}
        report={report}
        diagnosticCount={ws.diagnosticCounts}
        savedReportsTotal={ws.reportsData?.total ?? null}
      />

      {(ws.isAnalyzing ||
        ws.authNotice ||
        ws.validationError ||
        ws.analysisError ||
        (report && (!report.saved || !report.coverage.complete))) && (
        <div className="banner-stack">
          {ws.authNotice && (
            <div
              className={`banner banner--${ws.authNotice.tone}`}
              role={ws.authNotice.tone === 'error' ? 'alert' : 'status'}
              aria-live="polite"
            >
              <div className="banner-content">
                {ws.authNotice.tone === 'ok' ? (
                  <CheckCircle2 size={14} aria-hidden="true" />
                ) : (
                  <AlertTriangle size={14} aria-hidden="true" />
                )}
                <span>
                  <strong>{ws.authNotice.title}:</strong> {ws.authNotice.message}
                </span>
              </div>
              <div className="banner-actions">
                {ws.authNotice.showSignIn && (
                  <a
                    href="/api/auth/github"
                    className="btn btn--sm btn--primary"
                    onClick={() => ws.startGitHubSignIn()}
                  >
                    Sign in again
                  </a>
                )}
                {ws.authNotice.showSignOutToGuest && (
                  <button
                    type="button"
                    className="btn btn--sm"
                    onClick={() => void ws.signOut()}
                    disabled={ws.isLoggingOut}
                  >
                    Continue as guest
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={() => ws.setAuthNotice(null)}
                  aria-label="Dismiss account notice"
                >
                  <X size={12} />
                </button>
              </div>
            </div>
          )}

          {ws.isAnalyzing && (
            <div className="banner banner--loading" role="status" aria-live="polite">
              <div className="banner-content">
                <Loader2 size={14} className="spinner" aria-hidden="true" />
                <span>
                  Analyzing <strong>{ws.analyzingLabel ?? 'repository'}</strong> via static AST
                  parser… Previous results remain visible until completion.
                </span>
              </div>
              <button type="button" className="btn btn--sm" onClick={ws.cancelOngoingAnalysis}>
                Cancel
              </button>
            </div>
          )}

          {ws.validationError && (
            <div className="banner banner--error" role="alert">
              <div className="banner-content">
                <AlertTriangle size={14} aria-hidden="true" />
                <span>{ws.validationError}</span>
              </div>
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => ws.setValidationError(null)}
                aria-label="Dismiss validation error"
              >
                <X size={12} />
              </button>
            </div>
          )}

          {ws.analysisError && (
            <div className="banner banner--error" role="alert">
              <div className="banner-content">
                <AlertTriangle size={14} aria-hidden="true" />
                <span>
                  <strong>
                    {ws.analysisError.title}
                    {ws.analysisError.code ? ` (${ws.analysisError.code})` : ''}:
                  </strong>{' '}
                  {ws.analysisError.message}
                </span>
              </div>
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => ws.setAnalysisError(null)}
                aria-label="Dismiss analysis error"
              >
                <X size={12} />
              </button>
            </div>
          )}

          {report && !report.saved && (
            <div className="banner banner--warn" role="status">
              <div className="banner-content">
                <AlertTriangle size={14} aria-hidden="true" />
                <span>
                  <strong>Unsaved transient report:</strong> MongoDB persistence is unavailable, so
                  this analysis is not saved to session history.
                  {report.source === 'sample'
                    ? ' Built-in sample change impact queries remain functional.'
                    : ''}
                </span>
              </div>
            </div>
          )}

          {report && !report.coverage.complete && (
            <div className="banner banner--warn" role="status">
              <div className="banner-content">
                <AlertTriangle size={14} aria-hidden="true" />
                <span>
                  {ws.reportWarnings[0] ??
                    report.coverage.partialReason ??
                    `Partial coverage (${report.coverage.analyzedFiles} of ${report.coverage.supportedSourceFiles} supported files analyzed): some files were omitted by configured ingestion limits. Unresolved imports may target omitted files.`}
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      <div className={`workbench workbench--pane-${ws.mobilePane}`}>
        <FileExplorer
          nodes={report?.analysis.nodes ?? []}
          cycleNodePaths={ws.cycleNodeSet}
          selectedFile={ws.selectedFile}
          onSelectFile={(filePath) => {
            ws.selectFile(filePath);
          }}
          searchQuery={ws.fileSearch}
          onSearchChange={ws.setFileSearch}
        />

        <main id="main-content" className="panel panel--main" tabIndex={-1}>
          {renderMainContent()}
        </main>

        <SelectedFileInspector
          report={report}
          selectedFile={ws.selectedFile}
          selectedEdgeId={ws.selectedEdgeId}
          impact={ws.impact}
          isLoadingImpact={ws.isLoadingImpact}
          impactError={ws.impactError}
          onSelectFile={(filePath) => ws.selectFile(filePath)}
          onOpenTab={(tab) => {
            if (tab === 'dependencies') {
              ws.setGraphLayoutMode('topology');
            } else if (tab === 'impact') {
              ws.setGraphLayoutMode('atlas');
            }
            ws.setActiveTab(tab);
            ws.setMobilePane('workspace');
          }}
          onHighlightImpactPath={(filePath) => {
            ws.setHighlightedImpactFile(filePath);
            ws.setSelectedCycleIndex(null);
            ws.setActiveTab('impact');
          }}
        />
      </div>

      <StatusBar
        statusSnapshot={ws.statusSnapshot}
        authSession={ws.authSession}
        report={report}
        isAnalyzing={ws.isAnalyzing}
        analyzingLabel={ws.analyzingLabel}
      />
    </div>
  );
}
