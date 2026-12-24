import { AlertTriangle, ArrowRight, FileCode2, RefreshCw, Zap } from 'lucide-react';
import { useMemo } from 'react';
import type { ImpactResult, ReportDetail, StaticDependencyEdge } from '../../../../shared/types';
import type { WorkspaceTab } from '../../hooks/useRepoLensWorkspace';
import { edgeIdFor } from '../../utils/graphTransform';

interface SelectedFileInspectorProps {
  report: ReportDetail | null;
  selectedFile: string | null;
  selectedEdgeId: string | null;
  impact: ImpactResult | null;
  isLoadingImpact: boolean;
  impactError: string | null;
  onSelectFile: (filePath: string) => void;
  onOpenTab: (tab: WorkspaceTab) => void;
  onHighlightImpactPath: (filePath: string) => void;
}

export function SelectedFileInspector({
  report,
  selectedFile,
  selectedEdgeId,
  impact,
  isLoadingImpact,
  impactError,
  onSelectFile,
  onOpenTab,
  onHighlightImpactPath,
}: SelectedFileInspectorProps) {
  const fileNode = useMemo(
    () => report?.analysis.nodes.find((node) => node.path === selectedFile) ?? null,
    [report, selectedFile],
  );

  const outgoingEdges = useMemo(
    () => report?.analysis.edges.filter((edge) => edge.from === selectedFile) ?? [],
    [report, selectedFile],
  );

  const incomingEdges = useMemo(
    () => report?.analysis.edges.filter((edge) => edge.to === selectedFile) ?? [],
    [report, selectedFile],
  );

  const fileCycles = useMemo(() => {
    if (!report || !selectedFile) return [];
    return report.analysis.cycles.filter((cycle) => cycle.nodes.includes(selectedFile));
  }, [report, selectedFile]);

  const selectedEdge: StaticDependencyEdge | null = useMemo(() => {
    if (!report || !selectedEdgeId) return null;
    return report.analysis.edges.find((edge) => edgeIdFor(edge.from, edge.to) === selectedEdgeId) ?? null;
  }, [report, selectedEdgeId]);

  const fileIssues = useMemo(() => {
    if (!report || !selectedFile) return { unresolved: 0, unsupported: 0, parseFailures: 0, external: 0 };
    const a = report.analysis;
    return {
      unresolved: a.unresolvedImports.filter((i) => i.from === selectedFile).length +
        a.ambiguousImports.filter((i) => i.from === selectedFile).length +
        a.aliasImports.filter((i) => i.from === selectedFile).length +
        a.rootEscapeImports.filter((i) => i.from === selectedFile).length,
      unsupported: a.unsupportedForms.filter((f) => f.from === selectedFile).length,
      parseFailures: a.parseFailures.filter((p) => p.path === selectedFile).length,
      external: a.externalImports.filter((i) => i.from === selectedFile).length,
    };
  }, [report, selectedFile]);

  return (
    <aside className="panel panel--inspector" aria-label="Selected file inspector">
      <div className="panel-header">
        <h2 className="panel-title">
          <FileCode2 size={15} aria-hidden="true" />
          <span>File Inspector</span>
        </h2>
        {fileNode && <span className="pill">{fileNode.language}</span>}
      </div>

      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
        {!report || !selectedFile || !fileNode ? (
          <p className="muted">
            Select any analyzed file from the explorer or dependency graph to inspect its
            imports, direct and indirect importers, and diagnostics.
          </p>
        ) : (
          <>
            <div className="subcard">
              <div className="mono" style={{ fontSize: '0.82rem', fontWeight: 700 }}>
                {fileNode.path}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', marginTop: '0.5rem' }}>
                <span className="pill">{incomingEdges.length} direct importers</span>
                <span className="pill">{outgoingEdges.length} imports</span>
                {fileCycles.length > 0 && (
                  <span className="pill pill--warn">
                    <RefreshCw size={11} aria-hidden="true" />
                    {fileCycles.length} cycle{fileCycles.length > 1 ? 's' : ''}
                  </span>
                )}
                {fileNode.hasParseError && (
                  <span className="pill pill--error">
                    <AlertTriangle size={11} aria-hidden="true" />
                    Parse error
                  </span>
                )}
              </div>
            </div>

            {selectedEdge && (
              <div className="subcard" style={{ borderColor: 'var(--accent-border)' }}>
                <h3 className="subcard-title">
                  <span>Selected Edge</span>
                  <span className="pill pill--accent">{selectedEdge.typeOnly ? 'type-only' : selectedEdge.evidence}</span>
                </h3>
                <div className="path-chips" style={{ marginBottom: '0.5rem' }}>
                  <span className="path-chip">{selectedEdge.from}</span>
                  <ArrowRight size={13} />
                  <span className="path-chip">{selectedEdge.to}</span>
                </div>
                <ul className="list-clean">
                  {selectedEdge.sites.map((site, idx) => (
                    <li key={`${site.line}:${site.column}:${idx}`} className="evidence-card">
                      <div className="mono" style={{ fontSize: '0.74rem' }}>
                        L{site.line}:C{site.column} · {site.specifier}
                      </div>
                      <div className="muted" style={{ fontSize: '0.73rem' }}>
                        {site.kind} {site.typeOnly ? '(type-only)' : '(runtime)'}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="subcard">
              <h3 className="subcard-title">
                <span>Change Impact</span>
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={() => onOpenTab('impact')}
                >
                  <Zap size={12} aria-hidden="true" />
                  <span>Full Impact</span>
                </button>
              </h3>

              {isLoadingImpact && <p className="muted">Computing reverse impact…</p>}
              {impactError && <p className="muted" style={{ color: 'var(--danger)' }}>{impactError}</p>}
              {!isLoadingImpact && !impactError && impact && (
                <>
                  <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap', marginBottom: '0.55rem' }}>
                    <span className="pill pill--ok">{impact.directPaths.length} direct</span>
                    <span className="pill pill--accent">{impact.indirectPaths.length} indirect</span>
                    <span className="pill">
                      {impact.directPaths.length + impact.indirectPaths.length} total
                    </span>
                  </div>

                  {impact.direct.length === 0 && impact.indirect.length === 0 ? (
                    <p className="muted">No other analyzed files import {selectedFile}.</p>
                  ) : (
                    <ul className="list-clean">
                      {[...impact.direct, ...impact.indirect].slice(0, 6).map((item) => (
                        <li key={item.path}>
                          <button
                            type="button"
                            className="evidence-card clickable-row"
                            onClick={() => {
                              onHighlightImpactPath(item.path);
                              onOpenTab('dependencies');
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.4rem' }}>
                              <span className="mono" style={{ fontSize: '0.75rem', fontWeight: 600 }}>
                                {item.path}
                              </span>
                              <span className="pill">hop {item.distance}</span>
                            </div>
                            <span className="muted" style={{ fontSize: '0.72rem' }}>
                              {item.pathInImportDirection.join(' → ')}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </div>

            <div className="subcard">
              <h3 className="subcard-title">
                <span>Imports ({outgoingEdges.length})</span>
              </h3>
              {outgoingEdges.length === 0 ? (
                <p className="muted">No resolved internal imports from this file.</p>
              ) : (
                <ul className="list-clean">
                  {outgoingEdges.map((edge) => (
                    <li key={edge.to}>
                      <button
                        type="button"
                        className="evidence-card clickable-row"
                        onClick={() => onSelectFile(edge.to)}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.4rem' }}>
                          <span className="mono" style={{ fontSize: '0.75rem' }}>{edge.to}</span>
                          <span className="lang-tag">
                            L{edge.location.line}{edge.typeOnly ? ' · type' : ''}
                          </span>
                        </div>
                        <span className="mono muted" style={{ fontSize: '0.72rem' }}>
                          {edge.location.specifier}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="subcard">
              <h3 className="subcard-title">
                <span>File Diagnostics</span>
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={() => onOpenTab('diagnostics')}
                >
                  Inspect
                </button>
              </h3>
              <dl className="dl-grid">
                <dt>External pkgs</dt>
                <dd>{fileIssues.external}</dd>
                <dt>Unresolved / issues</dt>
                <dd>{fileIssues.unresolved}</dd>
                <dt>Unsupported forms</dt>
                <dd>{fileIssues.unsupported}</dd>
                <dt>Parse failures</dt>
                <dd>{fileIssues.parseFailures}</dd>
              </dl>
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
