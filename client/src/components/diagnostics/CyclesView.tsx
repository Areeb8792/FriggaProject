import { ArrowRight, CheckCircle2, Network } from 'lucide-react';
import type { DirectedCycle } from '../../../../shared/types';

interface CyclesViewProps {
  cycles: readonly DirectedCycle[];
  selectedCycleIndex: number | null;
  onSelectCycle: (index: number) => void;
  onHighlightCycleInGraph: (index: number) => void;
}

export function CyclesView({
  cycles,
  selectedCycleIndex,
  onSelectCycle,
  onHighlightCycleInGraph,
}: CyclesViewProps) {
  if (cycles.length === 0) {
    return (
      <div className="spec-sheet">
        <div className="section-header-inline">
          <h2 className="atlas-page-title">Circular Dependencies</h2>
          <span className="inline-status inline-status--ok">
            <CheckCircle2 size={13} aria-hidden="true" /> 0 detected
          </span>
        </div>
        <p className="muted" style={{ margin: 0 }}>
          No circular dependency witnesses were found across the analyzed files in this report.
        </p>
      </div>
    );
  }

  return (
    <div className="spec-sheet">
      <div className="spec-sheet-header">
        <div>
          <span className="spec-eyebrow mono">STRONGLY CONNECTED COMPONENTS</span>
          <h2 className="atlas-page-title">
            Circular Dependency Witnesses ({cycles.length})
          </h2>
          <p className="muted" style={{ margin: '0.2rem 0 0' }}>
            Ordered closed directed paths verified by Tarjan SCC and bounded DFS traversal.
          </p>
        </div>
      </div>

      <ul className="cycle-ledger">
        {cycles.map((cycle, index) => {
          const isSelected = selectedCycleIndex === index;
          return (
            <li
              key={`${cycle.nodes.join('->')}:${index}`}
              className={`cycle-entry ${isSelected ? 'cycle-entry--selected' : ''}`}
            >
              <div className="cycle-entry-top">
                <div className="cycle-entry-badges mono">
                  <span className="cycle-tag">Cycle #{index + 1}</span>
                  <span className="muted">length {cycle.length}</span>
                  {cycle.isSelfLoop && <span className="cycle-tag">self-loop</span>}
                </div>

                <div className="impact-item-actions">
                  <button
                    type="button"
                    className="btn btn--sm"
                    onClick={() => onSelectCycle(index)}
                  >
                    {isSelected ? 'Selected' : 'Select'}
                  </button>
                  <button
                    type="button"
                    className="btn btn--sm btn--primary"
                    onClick={() => onHighlightCycleInGraph(index)}
                  >
                    <Network size={12} aria-hidden="true" />
                    <span>Highlight in Graph</span>
                  </button>
                </div>
              </div>

              <div className="path-chips" style={{ marginTop: '0.45rem' }}>
                {cycle.nodes.map((nodePath, stepIdx) => (
                  <span
                    key={`${nodePath}:${stepIdx}`}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}
                  >
                    <span className="path-chip path-chip--copper">{nodePath}</span>
                    {stepIdx < cycle.nodes.length - 1 && (
                      <ArrowRight size={12} className="marker-copper" aria-hidden="true" />
                    )}
                  </span>
                ))}
              </div>

              <ul className="list-tight" style={{ marginTop: '0.45rem' }}>
                {cycle.steps.map((step, stepIdx) => (
                  <li
                    key={`${step.from}->${step.to}:${stepIdx}`}
                    className="muted"
                    style={{ fontSize: '0.75rem' }}
                  >
                    <span className="mono">{step.from}</span> →{' '}
                    <span className="mono">{step.to}</span> via <code>{step.specifier}</code> at
                    L{step.line}:C{step.column} {step.typeOnly ? '(type-only)' : '(runtime)'}
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
