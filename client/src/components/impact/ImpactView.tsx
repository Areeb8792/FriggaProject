import { AlertTriangle, ArrowRight, ChevronDown, ChevronUp, Network } from 'lucide-react';
import { useState } from 'react';
import type {
  AffectedFile,
  AnalysisResult,
  ImpactResult,
} from '../../../../shared/types';
import type { GraphFilterMode, GraphLayoutMode } from '../../utils/graphTransform';
import { DependencyGraphView } from '../graph/DependencyGraphView';

interface ImpactViewProps {
  reportId: string;
  analysis: AnalysisResult;
  coverageComplete: boolean;
  selectedFile: string | null;
  selectedEdgeId: string | null;
  impact: ImpactResult | null;
  isLoading: boolean;
  error: string | null;
  highlightedImpactFile: string | null;
  selectedCycleIndex: number | null;
  filterMode: GraphFilterMode;
  layoutMode: GraphLayoutMode;
  showAllEdgeLabels: boolean;
  onSelectEdge: (edgeId: string | null) => void;
  onFilterModeChange: (mode: GraphFilterMode) => void;
  onLayoutModeChange: (mode: GraphLayoutMode) => void;
  onToggleShowAllLabels: () => void;
  onClearHighlights: () => void;
  onHighlightImpactFile: (filePath: string) => void;
  onInspectInGraph: (filePath: string) => void;
  onSelectTargetFile: (filePath: string) => void;
}

export function ImpactView({
  reportId,
  analysis,
  coverageComplete,
  selectedFile,
  selectedEdgeId,
  impact,
  isLoading,
  error,
  highlightedImpactFile,
  selectedCycleIndex,
  filterMode,
  layoutMode,
  showAllEdgeLabels,
  onSelectEdge,
  onFilterModeChange,
  onLayoutModeChange,
  onToggleShowAllLabels,
  onClearHighlights,
  onHighlightImpactFile,
  onInspectInGraph,
  onSelectTargetFile,
}: ImpactViewProps) {
  const [showBreakdown, setShowBreakdown] = useState<boolean>(false);

  if (!selectedFile) {
    return (
      <div className="spec-sheet">
        <div className="spec-sheet-header">
          <h2 className="atlas-page-title">Reverse dependency map</h2>
          <p className="muted" style={{ margin: 0 }}>
            Select any module in the explorer to compute direct and indirect reverse-import impact
            paths.
          </p>
        </div>
      </div>
    );
  }

  const renderGroup = (title: string, items: readonly AffectedFile[]) => (
    <section className="impact-group">
      <div className="section-header-inline">
        <h3 className="atlas-subheading">{title}</h3>
        <span className="mono muted" style={{ fontSize: '0.75rem' }}>
          {items.length}
        </span>
      </div>
      {items.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>
          None detected.
        </p>
      ) : (
        <ul className="impact-list">
          {items.map((item) => {
            const isHighlighted = highlightedImpactFile === item.path;
            return (
              <li
                key={item.path}
                className={`impact-item ${isHighlighted ? 'impact-item--active' : ''}`}
              >
                <div className="impact-item-header">
                  <button
                    type="button"
                    className="btn btn--sm"
                    onClick={() => onSelectTargetFile(item.path)}
                    title={`Select ${item.path} as focus module`}
                  >
                    <span className="mono">{item.path}</span>
                  </button>

                  <div className="impact-item-actions">
                    <span className="mono muted" style={{ fontSize: '0.73rem' }}>
                      {item.distance} {item.distance === 1 ? 'hop' : 'hops'}
                    </span>
                    <button
                      type="button"
                      className="btn btn--sm"
                      onClick={() => {
                        onHighlightImpactFile(item.path);
                        onInspectInGraph(item.path);
                      }}
                    >
                      <Network size={12} aria-hidden="true" />
                      <span>Highlight Path</span>
                    </button>
                  </div>
                </div>

                <div className="path-chips" aria-label="Shortest dependency path">
                  {item.pathInImportDirection.map((segment, index) => (
                    <span
                      key={`${segment}:${index}`}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '0.28rem' }}
                    >
                      <span className="path-chip">{segment}</span>
                      {index < item.pathInImportDirection.length - 1 && (
                        <ArrowRight size={11} aria-hidden="true" />
                      )}
                    </span>
                  ))}
                </div>

                <ul className="list-tight" style={{ marginTop: '0.25rem' }}>
                  {item.steps.map((step, idx) => (
                    <li key={`${step.from}->${step.to}:${idx}`} className="muted" style={{ fontSize: '0.74rem' }}>
                      <span className="mono">{step.from}</span> imports{' '}
                      <span className="mono">{step.to}</span> via{' '}
                      <code>{step.specifier}</code> at L{step.line}:C{step.column}{' '}
                      {step.typeOnly ? '(type-only)' : '(runtime)'}
                    </li>
                  ))}
                </ul>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );

  return (
    <div className="impact-workspace">
      <div className="impact-atlas-stage">
        <DependencyGraphView
          reportId={reportId}
          analysis={analysis}
          coverageComplete={coverageComplete}
          selectedFile={selectedFile}
          selectedEdgeId={selectedEdgeId}
          impact={impact}
          highlightedImpactFile={highlightedImpactFile}
          selectedCycleIndex={selectedCycleIndex}
          filterMode={filterMode}
          layoutMode={layoutMode}
          showAllEdgeLabels={showAllEdgeLabels}
          onSelectFile={onSelectTargetFile}
          onSelectEdge={onSelectEdge}
          onFilterModeChange={onFilterModeChange}
          onLayoutModeChange={onLayoutModeChange}
          onToggleShowAllLabels={onToggleShowAllLabels}
          onClearHighlights={onClearHighlights}
        />
      </div>

      <div className="impact-breakdown-drawer">
        <div className="impact-summary-bar">
          <div className="impact-summary-metrics">
            <span className="mono" style={{ fontWeight: 600 }}>
              {selectedFile}
            </span>
            {impact && (
              <div className="impact-counters mono">
                <span className="counter-chip counter-chip--direct">{impact.directPaths.length} direct</span>
                <span className="counter-chip">{impact.indirectPaths.length} indirect</span>
                <span className="counter-chip">
                  {impact.directPaths.length + impact.indirectPaths.length} total affected
                </span>
                <span className="counter-chip">self excluded</span>
              </div>
            )}
          </div>

          <button
            type="button"
            className="btn btn--sm"
            onClick={() => setShowBreakdown((prev) => !prev)}
            aria-expanded={showBreakdown}
          >
            {showBreakdown ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
            <span>{showBreakdown ? 'Hide Paths & Evidence' : 'Show Paths & Evidence'}</span>
          </button>
        </div>

        {showBreakdown && (
          <div className="impact-breakdown-body">
            {isLoading && <div className="atlas-notice">Computing reverse BFS impact…</div>}
            {error && (
              <div className="atlas-notice atlas-notice--danger" role="alert">
                {error}
              </div>
            )}

            {!isLoading && !error && impact && (
              <>
                {impact.truncated && (
                  <div className="atlas-notice atlas-notice--warn">
                    <AlertTriangle size={14} aria-hidden="true" />
                    <span>{impact.truncationReason ?? 'Reverse-impact traversal was truncated.'}</span>
                  </div>
                )}

                <p className="muted" style={{ margin: '0 0 0.65rem', fontSize: '0.76rem' }}>
                  Static import evidence shows potentially affected files in this analyzed
                  snapshot; it does not guarantee runtime failure on every edit.
                </p>

                <div className="impact-groups-grid">
                  {renderGroup('Directly Affected (1 hop)', impact.direct)}
                  {renderGroup('Indirectly Affected (2+ hops)', impact.indirect)}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
