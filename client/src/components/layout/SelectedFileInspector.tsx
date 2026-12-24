import { AlertTriangle, ArrowRight, Network, RefreshCw } from 'lucide-react';
import { useMemo } from 'react';
import type { ImpactResult, ReportDetail, StaticDependencyEdge } from '../../../../shared/types';
import type { WorkspaceTab } from '../../hooks/useRepoLensWorkspace';
import { formatLanguageShort } from '../../utils/formatting';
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

  const fileCycles = useMemo(() => {
    if (!report || !selectedFile) return [];
    return report.analysis.cycles.filter((cycle) => cycle.nodes.includes(selectedFile));
  }, [report, selectedFile]);

  const selectedEdge: StaticDependencyEdge | null = useMemo(() => {
    if (!report || !selectedEdgeId) return null;
    return report.analysis.edges.find((edge) => edgeIdFor(edge.from, edge.to) === selectedEdgeId) ?? null;
  }, [report, selectedEdgeId]);

  const fileIssues = useMemo(() => {
    if (!report || !selectedFile) {
      return { unresolved: 0, unsupported: 0, parseFailures: 0, external: 0 };
    }
    const a = report.analysis;
    return {
      unresolved:
        a.unresolvedImports.filter((i) => i.from === selectedFile).length +
        a.ambiguousImports.filter((i) => i.from === selectedFile).length +
        a.aliasImports.filter((i) => i.from === selectedFile).length +
        a.rootEscapeImports.filter((i) => i.from === selectedFile).length,
      unsupported: a.unsupportedForms.filter((f) => f.from === selectedFile).length,
      parseFailures: a.parseFailures.filter((p) => p.path === selectedFile).length,
      external: a.externalImports.filter((i) => i.from === selectedFile).length,
    };
  }, [report, selectedFile]);

  const totalAffected = impact ? impact.directPaths.length + impact.indirectPaths.length : 0;
  const formattedAffectedCount =
    totalAffected < 10 ? `0${totalAffected}` : String(totalAffected);

  return (
    <aside className="panel panel--inspector" aria-label="Selected file inspector">
      <div className="panel-header">
        <h2 className="panel-section-heading">IMPACT INSPECTOR</h2>
        {fileNode && <span className="mono panel-count">{formatLanguageShort(fileNode.language)}</span>}
      </div>

      <div className="inspector-scroll">
        {!report || !selectedFile || !fileNode ? (
          <div className="inspector-section">
            <p className="muted" style={{ margin: 0 }}>
              Select any analyzed module from the file list or canvas to inspect reverse dependents,
              shortest import paths, and evidence.
            </p>
          </div>
        ) : (
          <>
            <section className="inspector-section">
              <div className="inspector-filename mono" title={fileNode.path}>
                {fileNode.path}
              </div>

              {fileNode.hasParseError && (
                <div className="inspector-alert inspector-alert--danger">
                  <AlertTriangle size={12} aria-hidden="true" />
                  <span>Parser syntax error — outgoing edges suppressed</span>
                </div>
              )}

              {isLoadingImpact ? (
                <div className="muted" style={{ marginTop: '0.55rem' }}>
                  Computing reverse BFS impact…
                </div>
              ) : impactError ? (
                <div className="inspector-alert inspector-alert--danger" style={{ marginTop: '0.55rem' }}>
                  {impactError}
                </div>
              ) : (
                <div className="inspector-hero-metric">
                  <span className="inspector-metric-num mono">{formattedAffectedCount}</span>
                  <div className="inspector-metric-copy">
                    <span>affected {totalAffected === 1 ? 'file' : 'files'}</span>
                    <span className="inspector-metric-note">
                      Static evidence only; not a runtime guarantee
                    </span>
                  </div>
                </div>
              )}
            </section>

            {selectedEdge && (
              <section className="inspector-section">
                <div className="inspector-section-header">
                  <h3 className="inspector-heading">SELECTED CONNECTION</h3>
                  <span className="mono muted" style={{ fontSize: '0.7rem' }}>
                    {selectedEdge.typeOnly ? 'type-only' : selectedEdge.evidence}
                  </span>
                </div>
                <div className="mono inspector-edge-headline">
                  {selectedEdge.from} imports {selectedEdge.to}
                </div>
                <ul className="list-tight" style={{ marginTop: '0.4rem' }}>
                  {selectedEdge.sites.map((site, idx) => (
                    <li key={`${site.line}:${site.column}:${idx}`} className="mono muted" style={{ fontSize: '0.74rem' }}>
                      Line {site.line}:C{site.column} · {site.specifier}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section className="inspector-section">
              <div className="inspector-section-header">
                <h3 className="inspector-heading">DIRECT IMPORTERS</h3>
                {impact && (
                  <span className="mono muted" style={{ fontSize: '0.72rem' }}>
                    {impact.direct.length}
                  </span>
                )}
              </div>
              {!impact || impact.direct.length === 0 ? (
                <p className="muted" style={{ margin: 0 }}>
                  None detected.
                </p>
              ) : (
                <ul className="inspector-list">
                  {impact.direct.map((item) => {
                    const line = item.steps[0]?.line;
                    return (
                      <li key={item.path} className="inspector-list-item">
                        <button
                          type="button"
                          className="inspector-row-btn"
                          onClick={() => onSelectFile(item.path)}
                          title={`Select ${item.path}`}
                        >
                          <span className="mono inspector-row-path">{item.path}</span>
                          <span className="mono muted inspector-row-hop">
                            {line ? `L${line} · ` : ''}1 hop
                          </span>
                        </button>
                        <button
                          type="button"
                          className="inspector-path-btn"
                          onClick={() => onHighlightImpactPath(item.path)}
                          title={`Highlight path from ${item.path}`}
                          aria-label={`Highlight shortest path from ${item.path}`}
                        >
                          <Network size={11} aria-hidden="true" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section className="inspector-section">
              <div className="inspector-section-header">
                <h3 className="inspector-heading">INDIRECT IMPORTERS</h3>
                <button
                  type="button"
                  className="inline-link-btn"
                  onClick={() => onOpenTab('impact')}
                >
                  Full Impact
                </button>
              </div>
              {!impact || impact.indirect.length === 0 ? (
                <p className="muted" style={{ margin: 0 }}>
                  None detected.
                </p>
              ) : (
                <ul className="inspector-list">
                  {impact.indirect.map((item) => (
                    <li key={item.path} className="inspector-list-item inspector-list-item--stack">
                      <div className="inspector-row-line">
                        <button
                          type="button"
                          className="inspector-row-btn"
                          onClick={() => onSelectFile(item.path)}
                          title={`Select ${item.path}`}
                        >
                          <span className="mono inspector-row-path">{item.path}</span>
                          <span className="mono muted inspector-row-hop">
                            {item.distance} {item.distance === 1 ? 'hop' : 'hops'}
                          </span>
                        </button>
                        <button
                          type="button"
                          className="inspector-path-btn"
                          onClick={() => onHighlightImpactPath(item.path)}
                          title={`Highlight shortest path from ${item.path}`}
                          aria-label={`Highlight shortest path from ${item.path}`}
                        >
                          <Network size={11} aria-hidden="true" />
                        </button>
                      </div>
                      <div className="mono inspector-chain">
                        {item.pathInImportDirection.map((seg, i) => (
                          <span key={`${seg}:${i}`} className="inspector-chain-seg">
                            <span>{seg}</span>
                            {i < item.pathInImportDirection.length - 1 && (
                              <ArrowRight size={10} aria-hidden="true" />
                            )}
                          </span>
                        ))}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {fileCycles.length > 0 && (
              <section className="inspector-section">
                <button
                  type="button"
                  className="inspector-cycle-link"
                  onClick={() => onOpenTab('cycles')}
                >
                  <RefreshCw size={12} aria-hidden="true" />
                  <span>
                    {fileCycles.length} circular {fileCycles.length === 1 ? 'dependency' : 'dependencies'}
                  </span>
                </button>
              </section>
            )}

            <section className="inspector-section">
              <div className="inspector-section-header">
                <h3 className="inspector-heading">OUTBOUND IMPORTS ({outgoingEdges.length})</h3>
                <button
                  type="button"
                  className="inline-link-btn"
                  onClick={() => onOpenTab('diagnostics')}
                >
                  Diagnostics ({fileIssues.unresolved + fileIssues.unsupported + fileIssues.parseFailures})
                </button>
              </div>
              {outgoingEdges.length === 0 ? (
                <p className="muted" style={{ margin: 0 }}>
                  No internal imports from this module.
                </p>
              ) : (
                <ul className="inspector-list">
                  {outgoingEdges.map((edge) => (
                    <li key={edge.to} className="inspector-list-item">
                      <button
                        type="button"
                        className="inspector-row-btn"
                        onClick={() => onSelectFile(edge.to)}
                      >
                        <span className="mono inspector-row-path">{edge.to}</span>
                        <span className="mono muted inspector-row-hop">
                          L{edge.location.line}
                          {edge.typeOnly ? ' · type' : ''}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </div>
    </aside>
  );
}
