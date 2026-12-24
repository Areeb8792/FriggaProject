import { ArrowRight, CheckCircle2, Network, RefreshCw } from 'lucide-react';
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
      <div className="subcard">
        <h3 className="subcard-title">
          <span>Circular Dependencies</span>
          <span className="pill pill--ok">
            <CheckCircle2 size={12} aria-hidden="true" /> 0 detected
          </span>
        </h3>
        <p className="muted" style={{ marginBottom: 0 }}>
          No circular dependency witnesses were found across the analyzed files in this report.
        </p>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
      <div className="subcard">
        <h3 className="subcard-title">
          <span>Detected Circular Dependency Witnesses ({cycles.length})</span>
          <span className="pill pill--warn">
            <RefreshCw size={11} aria-hidden="true" /> Amber graph highlights
          </span>
        </h3>
        <p className="muted" style={{ margin: 0 }}>
          Every cycle below is a real closed directed path verified by Tarjan SCC + bounded DFS.
          Select any witness to highlight its exact files and edges in amber inside the graph.
        </p>
      </div>

      <ul className="list-clean">
        {cycles.map((cycle, index) => {
          const isSelected = selectedCycleIndex === index;
          return (
            <li
              key={`${cycle.nodes.join('->')}:${index}`}
              className={`evidence-card ${isSelected ? 'evidence-card--cycle' : ''}`}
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
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                  <span className="pill pill--warn">Cycle #{index + 1}</span>
                  <span className="pill">length {cycle.length}</span>
                  {cycle.isSelfLoop && <span className="pill pill--warn">self-loop</span>}
                </div>

                <div style={{ display: 'flex', gap: '0.4rem' }}>
                  <button
                    type="button"
                    className="btn btn--sm"
                    onClick={() => onSelectCycle(index)}
                  >
                    {isSelected ? 'Selected' : 'Select'}
                  </button>
                  <button
                    type="button"
                    className="btn btn--sm btn--subtle"
                    onClick={() => onHighlightCycleInGraph(index)}
                  >
                    <Network size={12} aria-hidden="true" />
                    <span>Highlight in Graph</span>
                  </button>
                </div>
              </div>

              <div className="path-chips" style={{ marginTop: '0.25rem' }}>
                {cycle.nodes.map((nodePath, stepIdx) => (
                  <span
                    key={`${nodePath}:${stepIdx}`}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '0.28rem' }}
                  >
                    <span className="path-chip">{nodePath}</span>
                    {stepIdx < cycle.nodes.length - 1 && (
                      <ArrowRight size={12} color="#F59E0B" aria-hidden="true" />
                    )}
                  </span>
                ))}
              </div>

              <ul className="list-clean" style={{ marginTop: '0.35rem' }}>
                {cycle.steps.map((step, stepIdx) => (
                  <li
                    key={`${step.from}->${step.to}:${stepIdx}`}
                    className="muted"
                    style={{ fontSize: '0.76rem' }}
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
