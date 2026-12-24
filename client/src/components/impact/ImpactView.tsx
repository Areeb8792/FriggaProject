import { AlertTriangle, ArrowRight, Network, Zap } from 'lucide-react';
import type { AffectedFile, ImpactResult } from '../../../../shared/types';

interface ImpactViewProps {
  selectedFile: string | null;
  impact: ImpactResult | null;
  isLoading: boolean;
  error: string | null;
  highlightedImpactFile: string | null;
  onHighlightImpactFile: (filePath: string) => void;
  onInspectInGraph: (filePath: string) => void;
  onSelectTargetFile: (filePath: string) => void;
}

export function ImpactView({
  selectedFile,
  impact,
  isLoading,
  error,
  highlightedImpactFile,
  onHighlightImpactFile,
  onInspectInGraph,
  onSelectTargetFile,
}: ImpactViewProps) {
  if (!selectedFile) {
    return (
      <div className="subcard">
        <h3 className="subcard-title">Change Impact Analysis</h3>
        <p className="muted">
          Select any file in the explorer or dependency graph to compute its direct and indirect
          reverse-import dependents.
        </p>
      </div>
    );
  }

  const renderGroup = (title: string, items: readonly AffectedFile[], badgeClass: string) => (
    <section className="subcard">
      <h3 className="subcard-title">
        <span>{title}</span>
        <span className={`pill ${badgeClass}`}>{items.length}</span>
      </h3>
      {items.length === 0 ? (
        <p className="muted">None detected.</p>
      ) : (
        <ul className="list-clean">
          {items.map((item) => {
            const isHighlighted = highlightedImpactFile === item.path;
            return (
              <li
                key={item.path}
                className={`evidence-card ${isHighlighted ? 'evidence-card--active' : ''}`}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '0.5rem',
                    flexWrap: 'wrap',
                  }}
                >
                  <button
                    type="button"
                    className="btn btn--sm"
                    onClick={() => onSelectTargetFile(item.path)}
                    title={`Select ${item.path} as the new target`}
                  >
                    <span className="mono">{item.path}</span>
                  </button>

                  <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
                    <span className="pill">
                      hop {item.distance}
                    </span>
                    <button
                      type="button"
                      className="btn btn--sm btn--subtle"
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
                        <ArrowRight size={12} color="#9CA6B9" aria-hidden="true" />
                      )}
                    </span>
                  ))}
                </div>

                <ul className="list-clean" style={{ marginTop: '0.25rem' }}>
                  {item.steps.map((step, idx) => (
                    <li
                      key={`${step.from}->${step.to}:${idx}`}
                      className="muted"
                      style={{ fontSize: '0.75rem' }}
                    >
                      <span className="mono">{step.from}</span> imports{' '}
                      <span className="mono">{step.to}</span> via{' '}
                      <code>{step.specifier}</code> at L{step.line}:C{step.column}{' '}
                      {step.typeOnly ? '(type-only)' : '(static runtime/value)'}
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
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
      <div className="subcard">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '0.6rem',
            flexWrap: 'wrap',
          }}
        >
          <div>
            <div className="muted" style={{ fontSize: '0.73rem', textTransform: 'uppercase' }}>
              Change Impact Target
            </div>
            <div className="mono" style={{ fontSize: '1rem', fontWeight: 700 }}>
              <Zap size={14} color="#8B7CF6" style={{ marginRight: '0.35rem' }} aria-hidden="true" />
              {selectedFile}
            </div>
          </div>

          {impact && (
            <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
              <span className="pill pill--ok">{impact.directPaths.length} direct</span>
              <span className="pill pill--accent">{impact.indirectPaths.length} indirect</span>
              <span className="pill">
                {impact.directPaths.length + impact.indirectPaths.length} total affected
              </span>
              <span className="pill">self excluded</span>
            </div>
          )}
        </div>

        <p className="muted" style={{ marginBottom: 0, marginTop: '0.55rem' }}>
          Static import evidence shows potentially affected files in this analyzed snapshot; it is
          not a guarantee that every edit causes a runtime failure.
        </p>
      </div>

      {isLoading && <div className="banner banner--loading">Computing reverse BFS impact…</div>}
      {error && (
        <div className="banner banner--error" role="alert">
          {error}
        </div>
      )}

      {!isLoading && !error && impact && (
        <>
          {impact.truncated && (
            <div className="banner banner--warn">
              <div className="banner-content">
                <AlertTriangle size={15} aria-hidden="true" />
                <span>{impact.truncationReason ?? 'Reverse-impact traversal was truncated.'}</span>
              </div>
            </div>
          )}

          {renderGroup('Directly Affected Files (1 hop)', impact.direct, 'pill--ok')}
          {renderGroup('Indirectly Affected Files (2+ hops)', impact.indirect, 'pill--accent')}
        </>
      )}
    </div>
  );
}
