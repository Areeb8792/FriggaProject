import {
  Background,
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useNodesInitialized,
  useReactFlow,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import { AlertCircle, Eye, List, Maximize2, Network, RefreshCw } from 'lucide-react';
import { memo, useEffect, useMemo, useState } from 'react';
import type { AnalysisResult, ImpactResult } from '../../../../shared/types';
import { formatLanguageShort } from '../../utils/formatting';
import {
  buildDependencyGraph,
  type GraphFilterMode,
  type PositionedGraphNode,
} from '../../utils/graphTransform';

interface RepoNodeData extends Record<string, unknown> {
  node: PositionedGraphNode;
}

const RepoFileNode = memo(function RepoFileNode({ data }: NodeProps<Node<RepoNodeData>>) {
  const item = data.node;
  return (
    <div className={`graph-node graph-node--${item.role}`} title={item.fullPath}>
      <Handle
        type="target"
        position={Position.Left}
        style={{ background: '#475569', border: 'none', width: 7, height: 7 }}
      />
      <div className="graph-node-top">
        <span className="graph-node-label">{item.label}</span>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', flexShrink: 0 }}>
          {item.hasParseError && (
            <AlertCircle size={12} color="#F87171" aria-label="Parse failure" />
          )}
          {item.inCycle && <RefreshCw size={11} color="#F59E0B" aria-label="In cycle" />}
          <span className="lang-tag">{formatLanguageShort(item.language)}</span>
        </div>
      </div>
      <div className="graph-node-meta">
        <span className="graph-node-dir">{item.directory}</span>
        <span className="mono">
          {item.inboundCount}↓ {item.outboundCount}↑
        </span>
      </div>
      <Handle
        type="source"
        position={Position.Right}
        style={{ background: '#8B7CF6', border: 'none', width: 7, height: 7 }}
      />
    </div>
  );
});

const NODE_TYPES = { repoFile: RepoFileNode };

const BackArcEdge = memo(function BackArcEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  label,
  style,
  markerEnd,
}: EdgeProps) {
  const dx = Math.max(80, Math.abs(sourceX - targetX) * 0.45);
  const topY = Math.min(sourceY, targetY) - 82;
  const edgePath = `M ${sourceX} ${sourceY} C ${sourceX + dx * 0.5} ${topY}, ${targetX - dx * 0.5} ${topY}, ${targetX} ${targetY}`;
  const labelX = (sourceX + targetX) / 2;
  const labelY = topY + 14;

  return (
    <>
      <BaseEdge id={id} path={edgePath} style={style} markerEnd={markerEnd} />
      {label && (
        <EdgeLabelRenderer>
          <div
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              background: '#111520',
              color: '#E6E9F0',
              border: '1px solid #394661',
              borderRadius: 4,
              padding: '1px 5px',
              fontSize: 11,
              fontFamily: 'var(--font-mono)',
              fontWeight: 600,
              pointerEvents: 'none',
            }}
          >
            {label}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
});

const EDGE_TYPES = { backArc: BackArcEdge };

function edgeStrokeColor(highlight: string): string {
  switch (highlight) {
    case 'cycle':
      return '#F59E0B';
    case 'impact-path':
      return '#2DD4BF';
    case 'selected-incident':
      return '#8B7CF6';
    case 'dimmed':
      return '#283144';
    default:
      return '#52607A';
  }
}

interface FitViewTriggerProps {
  graphKey: string;
}

function FitViewTrigger({ graphKey }: FitViewTriggerProps) {
  const { fitView } = useReactFlow();
  const nodesInitialized = useNodesInitialized();
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fitView({ padding: 0.28, duration: 150 });
    }, 30);
    return () => window.clearTimeout(timer);
  }, [fitView, graphKey, nodesInitialized]);

  return null;
}

function ResetViewButton() {
  const { fitView } = useReactFlow();
  return (
    <button
      type="button"
      className="btn btn--sm"
      onClick={() => void fitView({ padding: 0.28, duration: 220 })}
    >
      <Maximize2 size={12} aria-hidden="true" />
      <span>Fit / Reset View</span>
    </button>
  );
}

interface DependencyGraphViewProps {
  reportId: string;
  analysis: AnalysisResult;
  coverageComplete: boolean;
  selectedFile: string | null;
  selectedEdgeId: string | null;
  impact: ImpactResult | null;
  highlightedImpactFile: string | null;
  selectedCycleIndex: number | null;
  filterMode: GraphFilterMode;
  showAllEdgeLabels: boolean;
  onSelectFile: (filePath: string) => void;
  onSelectEdge: (edgeId: string | null) => void;
  onFilterModeChange: (mode: GraphFilterMode) => void;
  onToggleShowAllLabels: () => void;
  onClearHighlights: () => void;
}

export function DependencyGraphView({
  reportId,
  analysis,
  coverageComplete,
  selectedFile,
  selectedEdgeId,
  impact,
  highlightedImpactFile,
  selectedCycleIndex,
  filterMode,
  showAllEdgeLabels,
  onSelectFile,
  onSelectEdge,
  onFilterModeChange,
  onToggleShowAllLabels,
  onClearHighlights,
}: DependencyGraphViewProps) {
  const [viewMode, setViewMode] = useState<'graph' | 'list'>('graph');

  const built = useMemo(
    () =>
      buildDependencyGraph({
        analysis,
        selectedFile,
        filterMode,
        impact,
        highlightedImpactFile,
        selectedCycleIndex,
        showAllLabels: showAllEdgeLabels,
      }),
    [
      analysis,
      selectedFile,
      filterMode,
      impact,
      highlightedImpactFile,
      selectedCycleIndex,
      showAllEdgeLabels,
    ],
  );

  const flowNodes: Node<RepoNodeData>[] = useMemo(
    () =>
      built.nodes.map((node) => ({
        id: node.id,
        type: 'repoFile',
        position: { x: node.x, y: node.y },
        initialWidth: node.width,
        initialHeight: node.height,
        data: { node },
        selected: node.id === selectedFile,
        draggable: false,
      })),
    [built.nodes, selectedFile],
  );

  const nodeXById = useMemo(
    () => new Map(built.nodes.map((node) => [node.id, node.x])),
    [built.nodes],
  );

  const flowEdges: Edge[] = useMemo(
    () =>
      built.edges.map((edge) => {
        const stroke = edgeStrokeColor(edge.highlight);
        const isEmphasized =
          edge.highlight === 'cycle' ||
          edge.highlight === 'impact-path' ||
          edge.highlight === 'selected-incident';
        const fromX = nodeXById.get(edge.from) ?? 0;
        const toX = nodeXById.get(edge.to) ?? 0;
        const isBackEdge = fromX >= toX;
        return {
          id: edge.id,
          source: edge.from,
          target: edge.to,
          type: isBackEdge ? 'backArc' : 'smoothstep',
          animated: edge.highlight === 'cycle' || edge.highlight === 'impact-path',
          label: edge.showLabel ? edge.label : undefined,
          labelStyle: {
            fill: '#E6E9F0',
            fontSize: 11,
            fontFamily: 'var(--font-mono)',
            fontWeight: 600,
          },
          labelBgStyle: {
            fill: '#111520',
            fillOpacity: 0.9,
          },
          labelBgPadding: [4, 2],
          labelBgBorderRadius: 4,
          style: {
            stroke,
            strokeWidth: edge.id === selectedEdgeId ? 3 : isEmphasized ? 2.4 : 1.35,
            strokeDasharray: edge.edge.typeOnly ? '5 4' : undefined,
            opacity: edge.highlight === 'dimmed' ? 0.25 : 0.95,
          },
          markerEnd: {
            type: MarkerType.ArrowClosed,
            color: stroke,
            width: 16,
            height: 16,
          },
        };
      }),
    [built.edges, selectedEdgeId],
  );

  const graphKey = `${reportId}:${filterMode}:${built.nodes.length}:${built.edges.length}`;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.7rem' }}>
      <div className="graph-toolbar">
        <div className="segmented" role="group" aria-label="Graph filter mode">
          {(
            [
              { id: 'all', label: 'All Files' },
              { id: 'neighborhood', label: '1-Hop Neighborhood' },
              { id: 'impact', label: 'Reverse Impact' },
              { id: 'cycles', label: `Cycles (${analysis.cycles.length})` },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              className={`segmented-btn ${filterMode === item.id ? 'segmented-btn--active' : ''}`}
              onClick={() => onFilterModeChange(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
          {(highlightedImpactFile || selectedCycleIndex !== null) && (
            <button type="button" className="btn btn--sm" onClick={onClearHighlights}>
              Clear Highlight
            </button>
          )}
          {analysis.nodes.length > 18 && viewMode === 'graph' && (
            <button type="button" className="btn btn--sm" onClick={onToggleShowAllLabels}>
              <Eye size={12} aria-hidden="true" />
              <span>{showAllEdgeLabels ? 'Focus Labels' : 'All Edge Labels'}</span>
            </button>
          )}
          <div className="segmented" role="group" aria-label="Graph representation">
            <button
              type="button"
              className={`segmented-btn ${viewMode === 'graph' ? 'segmented-btn--active' : ''}`}
              onClick={() => setViewMode('graph')}
            >
              <Network size={12} style={{ marginRight: '0.25rem' }} aria-hidden="true" />
              Graph
            </button>
            <button
              type="button"
              className={`segmented-btn ${viewMode === 'list' ? 'segmented-btn--active' : ''}`}
              onClick={() => setViewMode('list')}
            >
              <List size={12} style={{ marginRight: '0.25rem' }} aria-hidden="true" />
              Accessible List
            </button>
          </div>
        </div>
      </div>

      {(built.summary.isSubsetFiltered || highlightedImpactFile || !coverageComplete) && (
        <div
          className={`banner ${!coverageComplete && !built.summary.isSubsetFiltered ? 'banner--warn' : ''}`}
          style={{ padding: '0.45rem 0.7rem', fontSize: '0.78rem' }}
        >
          <div className="banner-content">
            <span>
              <strong>View scope:</strong> {built.summary.description}
              {highlightedImpactFile
                ? ` Highlighting shortest path from ${highlightedImpactFile} to ${selectedFile}.`
                : ''}
              {!coverageComplete
                ? ' (Note: repository ingestion analyzed a partial file subset.)'
                : ''}
            </span>
          </div>
          {built.summary.isSubsetFiltered && (
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => onFilterModeChange('all')}
            >
              Show All ({analysis.nodes.length})
            </button>
          )}
        </div>
      )}

      {viewMode === 'graph' ? (
        <ReactFlowProvider>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
            <span className="muted" style={{ fontSize: '0.76rem' }}>
              Direction: <span className="mono">importer → imported</span> · Showing{' '}
              <strong>{built.summary.visibleNodes}</strong> of {built.summary.totalNodes} files and{' '}
              <strong>{built.summary.visibleEdges}</strong> of {built.summary.totalEdges} edges
              {built.summary.hideLabelsForDensity
                ? ' · Distant edge labels hidden for readability'
                : ''}
            </span>
            <ResetViewButton />
          </div>

          <div className="graph-canvas-wrap" aria-label="Interactive dependency graph">
            <ReactFlow
              nodes={flowNodes}
              edges={flowEdges}
              nodeTypes={NODE_TYPES}
              edgeTypes={EDGE_TYPES}
              onNodeClick={(_event, node) => onSelectFile(node.id)}
              onEdgeClick={(_event, edge) => onSelectEdge(edge.id)}
              onPaneClick={() => onSelectEdge(null)}
              minZoom={0.2}
              maxZoom={2}
              nodesConnectable={false}
              nodesDraggable={false}
              elementsSelectable
              fitView
            >
              <FitViewTrigger graphKey={graphKey} />
              <Background color="#283144" gap={20} size={1} />
              <Controls showInteractive={false} />
            </ReactFlow>
          </div>
        </ReactFlowProvider>
      ) : (
        <div className="subcard" aria-label="Accessible dependency edge list">
          <h3 className="subcard-title">
            <span>Directed Dependencies ({built.edges.length})</span>
            <span className="muted" style={{ fontWeight: 400 }}>
              importer → imported
            </span>
          </h3>
          {built.edges.length === 0 ? (
            <p className="muted">No edges visible under current filter.</p>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Importer</th>
                    <th>Imported</th>
                    <th>Specifier &amp; Location</th>
                    <th>Kind</th>
                  </tr>
                </thead>
                <tbody>
                  {built.edges.map((item) => (
                    <tr key={item.id}>
                      <td>
                        <button
                          type="button"
                          className="btn btn--sm"
                          onClick={() => onSelectFile(item.from)}
                        >
                          <span className="mono">{item.from}</span>
                        </button>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn--sm"
                          onClick={() => onSelectFile(item.to)}
                        >
                          <span className="mono">{item.to}</span>
                        </button>
                      </td>
                      <td className="mono">
                        {item.edge.location.specifier} (L{item.edge.location.line}:C
                        {item.edge.location.column})
                      </td>
                      <td>
                        {item.edge.evidence}
                        {item.edge.typeOnly ? ' · type-only' : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <div className="graph-legend" aria-label="Graph legend">
        <span className="legend-item">
          <span className="legend-swatch" style={{ background: '#8B7CF6' }} />
          Selected file / incident edge
        </span>
        <span className="legend-item">
          <span className="legend-swatch" style={{ background: '#2DD4BF' }} />
          Direct importer / highlighted impact path
        </span>
        <span className="legend-item">
          <span className="legend-swatch" style={{ background: '#60A5FA' }} />
          Indirect importer
        </span>
        <span className="legend-item">
          <span className="legend-swatch" style={{ background: '#F59E0B' }} />
          Circular dependency witness
        </span>
        <span className="legend-item">
          <span className="mono">---</span> Dashed edge = type-only import
        </span>
      </div>
    </div>
  );
}
