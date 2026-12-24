import {
  Background,
  BackgroundVariant,
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  ReactFlowProvider,
  ViewportPortal,
  getViewportForBounds,
  useReactFlow,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
  type Rect,
} from '@xyflow/react';
import { AlertCircle, Compass, Eye, List, Maximize2, Network, RefreshCw } from 'lucide-react';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { AnalysisResult, ImpactResult } from '../../../../shared/types';
import { formatLanguageShort } from '../../utils/formatting';
import {
  buildDependencyGraph,
  edgeIdFor,
  type BuiltDependencyGraph,
  type GraphFilterMode,
  type GraphLayoutMode,
  type PositionedGraphNode,
  type StyledGraphEdge,
} from '../../utils/graphTransform';

interface RepoNodeData extends Record<string, unknown> {
  node: PositionedGraphNode;
  layoutMode: GraphLayoutMode;
}

interface AtlasEdgeData extends Record<string, unknown> {
  fromRect: { x: number; y: number; width: number; height: number };
  toRect: { x: number; y: number; width: number; height: number };
  curveOffset: number;
  styledEdge: StyledGraphEdge;
}

function getCardBadgeText(node: PositionedGraphNode): string {
  if (node.role === 'selected') return 'target';
  if (node.isDirectImporter && node.inCycle) return '1 hop · cycle';
  if (node.isDirectImporter) return '1 hop';
  if (node.isIndirectImporter && node.hopDistance !== null) {
    return `${node.hopDistance} hops`;
  }
  if (node.inCycle) return 'cycle';
  if (node.isIsolated) return 'isolated';
  return node.directory === '.' ? 'root' : node.directory;
}

const RepoFileNode = memo(function RepoFileNode({ data }: NodeProps<Node<RepoNodeData>>) {
  const { node: item, layoutMode } = data;
  const isAtlas = layoutMode === 'atlas';
  const badgeText = getCardBadgeText(item);

  const cardClasses = [
    'graph-node',
    `graph-node--${item.role}`,
    item.inCycle ? 'graph-node--has-cycle' : '',
    item.hasParseError ? 'graph-node--has-error' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={cardClasses} title={item.fullPath}>
      <Handle
        type="target"
        position={Position.Left}
        className="graph-port graph-port--target"
        style={isAtlas ? { opacity: 0, pointerEvents: 'none' } : undefined}
      />
      <div className="graph-node-top">
        <span className="graph-node-label mono">{item.label}</span>
        <span className="graph-node-icons">
          {item.hasParseError && (
            <AlertCircle size={12} className="marker-danger" aria-label="Parse failure" />
          )}
          {item.inCycle && (
            <RefreshCw size={11} className="marker-copper" aria-label="In cycle" />
          )}
          <span className="graph-node-lang mono">{formatLanguageShort(item.language)}</span>
        </span>
      </div>
      <div className="graph-node-meta">
        <span className="graph-node-dir mono">{badgeText}</span>
        <span className="mono graph-node-deg">
          {item.inboundCount}↓ {item.outboundCount}↑
        </span>
      </div>
      <Handle
        type="source"
        position={Position.Right}
        className="graph-port graph-port--source"
        style={isAtlas ? { opacity: 0, pointerEvents: 'none' } : undefined}
      />
    </div>
  );
});

const NODE_TYPES = { repoFile: RepoFileNode };

function clipRayToRect(
  cx: number,
  cy: number,
  width: number,
  height: number,
  dx: number,
  dy: number,
): { x: number; y: number } {
  const hw = width / 2;
  const hh = height / 2;
  const scaleX = Math.abs(dx) > 1e-6 ? hw / Math.abs(dx) : Number.POSITIVE_INFINITY;
  const scaleY = Math.abs(dy) > 1e-6 ? hh / Math.abs(dy) : Number.POSITIVE_INFINITY;
  const t = Math.min(scaleX, scaleY);
  return {
    x: cx + dx * t,
    y: cy + dy * t,
  };
}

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
  const dx = Math.max(76, Math.abs(sourceX - targetX) * 0.45);
  const topY = Math.min(sourceY, targetY) - 78;
  const edgePath = `M ${sourceX} ${sourceY} C ${sourceX + dx * 0.5} ${topY}, ${targetX - dx * 0.5} ${topY}, ${targetX} ${targetY}`;
  const labelX = (sourceX + targetX) / 2;
  const labelY = topY + 14;

  return (
    <>
      <BaseEdge id={id} path={edgePath} style={style} markerEnd={markerEnd} />
      {label && (
        <EdgeLabelRenderer>
          <div
            className="edge-floating-label mono"
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            }}
          >
            {label}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
});

const AtlasEdge = memo(function AtlasEdge({
  id,
  data,
  label,
  style,
  markerEnd,
}: EdgeProps<Edge<AtlasEdgeData>>) {
  if (!data) {
    return null;
  }

  const { fromRect, toRect, curveOffset } = data;
  const sxCenter = fromRect.x + fromRect.width / 2;
  const syCenter = fromRect.y + fromRect.height / 2;
  const txCenter = toRect.x + toRect.width / 2;
  const tyCenter = toRect.y + toRect.height / 2;

  const isSelfLoop =
    fromRect.x === toRect.x && fromRect.y === toRect.y && fromRect.width === toRect.width;

  let edgePath: string;
  let labelX: number;
  let labelY: number;

  if (isSelfLoop) {
    const startX = fromRect.x + fromRect.width * 0.72;
    const startY = fromRect.y;
    const endX = fromRect.x + fromRect.width;
    const endY = fromRect.y + fromRect.height * 0.45;
    edgePath = `M ${startX} ${startY} C ${startX + 18} ${startY - 46}, ${endX + 46} ${endY - 22}, ${endX} ${endY}`;
    labelX = endX + 26;
    labelY = startY - 22;
  } else {
    const dx = txCenter - sxCenter;
    const dy = tyCenter - syCenter;
    const dist = Math.hypot(dx, dy) || 1;
    const ux = dx / dist;
    const uy = dy / dist;
    // Perpendicular unit normal for bidirectional arc separation.
    const nx = -uy;
    const ny = ux;

    const controlOffset = curveOffset;
    const midX = (sxCenter + txCenter) / 2 + nx * controlOffset;
    const midY = (syCenter + tyCenter) / 2 + ny * controlOffset;

    const pStart = clipRayToRect(
      sxCenter,
      syCenter,
      fromRect.width,
      fromRect.height,
      midX - sxCenter,
      midY - syCenter,
    );
    const pEnd = clipRayToRect(
      txCenter,
      tyCenter,
      toRect.width,
      toRect.height,
      midX - txCenter,
      midY - tyCenter,
    );

    if (Math.abs(controlOffset) < 1) {
      edgePath = `M ${pStart.x} ${pStart.y} L ${pEnd.x} ${pEnd.y}`;
      labelX = (pStart.x + pEnd.x) / 2;
      labelY = (pStart.y + pEnd.y) / 2;
    } else {
      const quadCtrlX = (sxCenter + txCenter) / 2 + nx * (controlOffset * 1.45);
      const quadCtrlY = (syCenter + tyCenter) / 2 + ny * (controlOffset * 1.45);
      edgePath = `M ${pStart.x} ${pStart.y} Q ${quadCtrlX} ${quadCtrlY} ${pEnd.x} ${pEnd.y}`;
      labelX = 0.25 * pStart.x + 0.5 * quadCtrlX + 0.25 * pEnd.x;
      labelY = 0.25 * pStart.y + 0.5 * quadCtrlY + 0.25 * pEnd.y;
    }
  }

  return (
    <>
      <BaseEdge id={id} path={edgePath} style={style} markerEnd={markerEnd} />
      {label && (
        <EdgeLabelRenderer>
          <div
            className="edge-floating-label mono"
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            }}
          >
            {label}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
});

const EDGE_TYPES = { backArc: BackArcEdge, atlas: AtlasEdge };

function edgeStrokeColor(highlight: string): string {
  switch (highlight) {
    case 'cycle':
      return '#B46B37';
    case 'impact-path':
      return '#243D4C';
    case 'selected-incident':
      return '#3F657A';
    case 'dimmed':
      return '#9CAEB3';
    default:
      return '#577B8D';
  }
}

function computeAtlasContentBounds(built: BuiltDependencyGraph): Rect {
  if (built.nodes.length === 0) {
    return { x: 0, y: 0, width: 100, height: 100 };
  }
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const node of built.nodes) {
    minX = Math.min(minX, node.x);
    minY = Math.min(minY, node.y);
    maxX = Math.max(maxX, node.x + node.width);
    maxY = Math.max(maxY, node.y + node.height);
  }

  if (built.isolatedBayBounds) {
    minX = Math.min(minX, built.isolatedBayBounds.x);
    minY = Math.min(minY, built.isolatedBayBounds.y);
    maxX = Math.max(maxX, built.isolatedBayBounds.x + built.isolatedBayBounds.width);
    maxY = Math.max(maxY, built.isolatedBayBounds.y + built.isolatedBayBounds.height);
  }

  if (built.centerPos && built.rings.length > 0) {
    built.rings.forEach((ring, rIdx) => {
      const labelAngle = rIdx === 0 ? -2.18 : -2.68;
      const lx = built.centerPos!.x + Math.cos(labelAngle) * ring.radius;
      const ly = built.centerPos!.y + Math.sin(labelAngle) * ring.radius;
      minX = Math.min(minX, lx - 36);
      maxX = Math.max(maxX, lx + 36);
      minY = Math.min(minY, ly - 18);
      maxY = Math.max(maxY, ly + 18);
    });
  }

  return {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

interface FitViewTriggerProps {
  graphKey: string;
  bounds: Rect;
  containerWidth: number;
  containerHeight: number;
  containerVisible: boolean;
}

function FitViewTrigger({
  graphKey,
  bounds,
  containerWidth,
  containerHeight,
  containerVisible,
}: FitViewTriggerProps) {
  const { setViewport } = useReactFlow();

  useEffect(() => {
    if (!containerVisible || containerWidth < 40 || containerHeight < 40) return;
    const applyFit = () => {
      const targetViewport = getViewportForBounds(
        bounds,
        containerWidth,
        containerHeight,
        0.2,
        1.35,
        0.12,
      );
      void setViewport(targetViewport, { duration: 0 });
    };
    const rafId = window.requestAnimationFrame(applyFit);
    const tId = window.setTimeout(() => window.requestAnimationFrame(applyFit), 90);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(tId);
    };
  }, [setViewport, graphKey, bounds, containerWidth, containerHeight, containerVisible]);

  return null;
}

interface ResetViewButtonProps {
  bounds: Rect;
  containerWidth: number;
  containerHeight: number;
}

function ResetViewButton({ bounds, containerWidth, containerHeight }: ResetViewButtonProps) {
  const { setViewport } = useReactFlow();
  return (
    <button
      type="button"
      className="btn btn--sm"
      onClick={() => {
        if (containerWidth < 40 || containerHeight < 40) return;
        const targetViewport = getViewportForBounds(
          bounds,
          containerWidth,
          containerHeight,
          0.2,
          1.35,
          0.12,
        );
        void setViewport(targetViewport, { duration: 150 });
      }}
    >
      <Maximize2 size={12} aria-hidden="true" />
      <span>Fit View</span>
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
  layoutMode: GraphLayoutMode;
  showAllEdgeLabels: boolean;
  title?: string;
  subtitle?: string;
  onSelectFile: (filePath: string) => void;
  onSelectEdge: (edgeId: string | null) => void;
  onFilterModeChange: (mode: GraphFilterMode) => void;
  onLayoutModeChange: (mode: GraphLayoutMode) => void;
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
  layoutMode,
  showAllEdgeLabels,
  title,
  subtitle,
  onSelectFile,
  onSelectEdge,
  onFilterModeChange,
  onLayoutModeChange,
  onToggleShowAllLabels,
  onClearHighlights,
}: DependencyGraphViewProps) {
  const [viewMode, setViewMode] = useState<'graph' | 'list'>('graph');
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const canvasWrapRef = useRef<HTMLDivElement | null>(null);
  const [containerSize, setContainerSize] = useState<{
    width: number;
    height: number;
    visible: boolean;
  }>({ width: 900, height: 600, visible: true });

  useEffect(() => {
    const el = canvasWrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined') {
      return;
    }
    const measure = (wRaw: number, hRaw: number) => {
      const w = Math.round(wRaw);
      const h = Math.round(hRaw);
      if (w <= 0 || h <= 0) {
        setContainerSize((prev) => (prev.visible ? { ...prev, visible: false } : prev));
      } else {
        setContainerSize((prev) =>
          prev.width === w && prev.height === h && prev.visible
            ? prev
            : { width: w, height: h, visible: true },
        );
      }
    };

    const initialRect = el.getBoundingClientRect();
    if (initialRect.width > 0 && initialRect.height > 0) {
      measure(initialRect.width, initialRect.height);
    }

    let rafId = 0;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      if (rafId) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        measure(entry.contentRect.width, entry.contentRect.height);
      });
    });
    observer.observe(el);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [viewMode]);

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
        layoutMode,
      }),
    [
      analysis,
      selectedFile,
      filterMode,
      impact,
      highlightedImpactFile,
      selectedCycleIndex,
      showAllEdgeLabels,
      layoutMode,
    ],
  );

  const contentBounds = useMemo(() => computeAtlasContentBounds(built), [built]);

  const flowNodes: Node<RepoNodeData>[] = useMemo(
    () =>
      built.nodes.map((node) => ({
        id: node.id,
        type: 'repoFile',
        position: { x: node.x, y: node.y },
        initialWidth: node.width,
        initialHeight: node.height,
        data: { node, layoutMode },
        selected: node.id === selectedFile,
        draggable: false,
      })),
    [built.nodes, layoutMode, selectedFile],
  );

  const nodeById = useMemo(
    () => new Map(built.nodes.map((node) => [node.id, node])),
    [built.nodes],
  );

  const edgeIdSet = useMemo(() => new Set(built.edges.map((e) => e.id)), [built.edges]);

  const flowEdges: Edge[] = useMemo(
    () =>
      built.edges.map((edge) => {
        const stroke = edgeStrokeColor(edge.highlight);
        const isEmphasized =
          edge.highlight === 'cycle' ||
          edge.highlight === 'impact-path' ||
          edge.highlight === 'selected-incident';
        const fromNode = nodeById.get(edge.from);
        const toNode = nodeById.get(edge.to);
        const reverseId = edgeIdFor(edge.to, edge.from);
        const hasReverseEdge = edge.from !== edge.to && edgeIdSet.has(reverseId);

        if (layoutMode === 'atlas' && fromNode && toNode) {
          const curveOffset = hasReverseEdge
            ? edge.highlight === 'cycle' && edge.from === selectedFile
              ? 46
              : edge.from < edge.to
                ? 36
                : 18
            : 0;
          const atlasData: AtlasEdgeData = {
            fromRect: {
              x: fromNode.x,
              y: fromNode.y,
              width: fromNode.width,
              height: fromNode.height,
            },
            toRect: {
              x: toNode.x,
              y: toNode.y,
              width: toNode.width,
              height: toNode.height,
            },
            curveOffset,
            styledEdge: edge,
          };
          return {
            id: edge.id,
            source: edge.from,
            target: edge.to,
            type: 'atlas',
            data: atlasData,
            animated: false,
            label: edge.showLabel ? edge.label : undefined,
            style: {
              stroke,
              strokeWidth:
                edge.id === selectedEdgeId || edge.id === hoveredEdgeId
                  ? 2.8
                  : isEmphasized
                    ? 2.1
                    : 1.35,
              strokeDasharray: edge.edge.typeOnly ? '5 4' : undefined,
              opacity: edge.highlight === 'dimmed' ? 0.45 : 0.95,
            },
            markerEnd: {
              type: MarkerType.ArrowClosed,
              color: stroke,
              width: 15,
              height: 15,
            },
          };
        }

        const fromX = fromNode?.x ?? 0;
        const toX = toNode?.x ?? 0;
        const isBackEdge = fromX >= toX;
        return {
          id: edge.id,
          source: edge.from,
          target: edge.to,
          type: isBackEdge ? 'backArc' : 'smoothstep',
          animated: false,
          label: edge.showLabel ? edge.label : undefined,
          labelStyle: {
            fill: '#243D4C',
            fontSize: 10,
            fontFamily: 'var(--font-mono)',
            fontWeight: 600,
          },
          labelBgStyle: {
            fill: '#F8F7F0',
            fillOpacity: 0.94,
          },
          labelBgPadding: [4, 2],
          labelBgBorderRadius: 2,
          style: {
            stroke,
            strokeWidth:
              edge.id === selectedEdgeId || edge.id === hoveredEdgeId
                ? 2.8
                : isEmphasized
                  ? 2.2
                  : 1.35,
            strokeDasharray: edge.edge.typeOnly ? '5 4' : undefined,
            opacity: edge.highlight === 'dimmed' ? 0.55 : 0.95,
          },
          markerEnd: {
            type: MarkerType.ArrowClosed,
            color: stroke,
            width: 15,
            height: 15,
          },
        };
      }),
    [built.edges, edgeIdSet, hoveredEdgeId, layoutMode, nodeById, selectedEdgeId, selectedFile],
  );

  const inspectedEdge = useMemo(() => {
    const activeId = hoveredEdgeId ?? selectedEdgeId;
    if (!activeId) return null;
    return built.edges.find((item) => item.id === activeId) ?? null;
  }, [built.edges, hoveredEdgeId, selectedEdgeId]);

  const graphKey = `${reportId}:${layoutMode}:${filterMode}:${selectedFile ?? 'none'}:${built.nodes.length}:${built.edges.length}`;

  const headingTitle =
    title ?? (layoutMode === 'atlas' ? 'Reverse dependency map' : 'Dependency topology');
  const headingSub =
    subtitle ??
    (layoutMode === 'atlas' && selectedFile
      ? `Focus: ${selectedFile}`
      : `${built.summary.visibleNodes} modules · ${built.summary.visibleEdges} edges · importer → imported`);

  return (
    <div className="graph-workspace">
      <div className="graph-header-bar">
        <div className="graph-title-block">
          <h2 className="graph-view-title">{headingTitle}</h2>
          <p className="graph-view-subtitle mono">{headingSub}</p>
        </div>

        <div className="graph-toolbar-controls">
          <div className="segmented" role="group" aria-label="Graph layout mode">
            <button
              type="button"
              className={`segmented-btn ${layoutMode === 'atlas' ? 'segmented-btn--active' : ''}`}
              onClick={() => onLayoutModeChange('atlas')}
            >
              <Compass size={12} aria-hidden="true" />
              <span>Impact Atlas</span>
            </button>
            <button
              type="button"
              className={`segmented-btn ${layoutMode === 'topology' ? 'segmented-btn--active' : ''}`}
              onClick={() => onLayoutModeChange('topology')}
            >
              <Network size={12} aria-hidden="true" />
              <span>Topology</span>
            </button>
          </div>

          <div className="segmented" role="group" aria-label="Graph filter mode">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'neighborhood', label: '1-Hop' },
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

          <div className="segmented" role="group" aria-label="Graph representation">
            <button
              type="button"
              className={`segmented-btn ${viewMode === 'graph' ? 'segmented-btn--active' : ''}`}
              onClick={() => setViewMode('graph')}
            >
              <Network size={12} aria-hidden="true" />
              <span>Canvas</span>
            </button>
            <button
              type="button"
              className={`segmented-btn ${viewMode === 'list' ? 'segmented-btn--active' : ''}`}
              onClick={() => setViewMode('list')}
            >
              <List size={12} aria-hidden="true" />
              <span>Accessible List</span>
            </button>
          </div>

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
        </div>
      </div>

      {(built.summary.isSubsetFiltered || highlightedImpactFile || !coverageComplete) && (
        <div
          className={`atlas-notice ${!coverageComplete && !built.summary.isSubsetFiltered ? 'atlas-notice--warn' : ''}`}
        >
          <div>
            <strong>View scope:</strong> {built.summary.description}
            {highlightedImpactFile
              ? ` Highlighting shortest path from ${highlightedImpactFile} to ${selectedFile}.`
              : ''}
            {!coverageComplete
              ? ' (Repository ingestion analyzed a partial file subset.)'
              : ''}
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
          <div className="graph-meta-strip">
            <span className="mono muted" style={{ fontSize: '0.73rem' }}>
              importer → imported · Showing <strong>{built.summary.visibleNodes}</strong> of{' '}
              {built.summary.totalNodes} files and <strong>{built.summary.visibleEdges}</strong> of{' '}
              {built.summary.totalEdges} edges
              {built.summary.hideLabelsForDensity ? ' · Distant labels hidden for clarity' : ''}
            </span>
            <ResetViewButton
              bounds={contentBounds}
              containerWidth={containerSize.width}
              containerHeight={containerSize.height}
            />
          </div>

          <div
            ref={canvasWrapRef}
            className="graph-canvas-wrap"
            aria-label="Interactive dependency graph"
          >
            {built.nodes.length === 0 ? (
              <div className="graph-empty-state">
                <p className="muted" style={{ margin: 0 }}>
                  No modules match the active graph filter. Switch back to <strong>All</strong> or
                  select another file in the index.
                </p>
              </div>
            ) : !containerSize.visible ? (
              <div className="graph-empty-state" />
            ) : (
              <ReactFlow
                className="atlas-flow"
                nodes={flowNodes}
                edges={flowEdges}
                nodeTypes={NODE_TYPES}
                edgeTypes={EDGE_TYPES}
                onNodeClick={(_event, node) => onSelectFile(node.id)}
                onEdgeClick={(_event, edge) => onSelectEdge(edge.id)}
                onEdgeMouseEnter={(_event, edge) => setHoveredEdgeId(edge.id)}
                onEdgeMouseLeave={() => setHoveredEdgeId(null)}
                onPaneClick={() => onSelectEdge(null)}
                minZoom={0.2}
                maxZoom={2.2}
                nodesConnectable={false}
                nodesDraggable={false}
                elementsSelectable
                fitView
                fitViewOptions={{ padding: 0.25 }}
              >
                {layoutMode === 'atlas' && built.centerPos && (
                  <ViewportPortal>
                    <svg
                      className="atlas-rings-svg"
                      aria-hidden="true"
                      style={{
                        position: 'absolute',
                        left: 0,
                        top: 0,
                        overflow: 'visible',
                        pointerEvents: 'none',
                      }}
                    >
                      <circle
                        cx={built.centerPos.x}
                        cy={built.centerPos.y}
                        r={104}
                        fill="none"
                        stroke="#96A7A8"
                        strokeWidth={1.1}
                        opacity={0.75}
                      />
                      {built.rings.map((ring, rIdx) => {
                        const labelAngle = rIdx === 0 ? -2.18 : -2.68;
                        const lx = Math.round(built.centerPos!.x + Math.cos(labelAngle) * ring.radius);
                        const ly = Math.round(built.centerPos!.y + Math.sin(labelAngle) * ring.radius);
                        return (
                          <g key={ring.distance}>
                            <circle
                              cx={built.centerPos!.x}
                              cy={built.centerPos!.y}
                              r={ring.radius}
                              fill="none"
                              stroke="#8EA2A5"
                              strokeWidth={1.15}
                              strokeDasharray="5 5"
                            />
                            <rect
                              x={lx - 28}
                              y={ly - 8}
                              width={56}
                              height={16}
                              rx={2}
                              fill="#F1F0E8"
                            />
                            <text
                              x={lx}
                              y={ly + 3.5}
                              textAnchor="middle"
                              className="atlas-ring-label"
                            >
                              {ring.label}
                            </text>
                          </g>
                        );
                      })}
                      {built.isolatedBayBounds && (
                        <g>
                          <rect
                            x={built.isolatedBayBounds.x}
                            y={built.isolatedBayBounds.y}
                            width={built.isolatedBayBounds.width}
                            height={built.isolatedBayBounds.height}
                            rx={3}
                            fill="#E8E9E1"
                            fillOpacity={0.72}
                            stroke="#BAC6C6"
                            strokeDasharray="4 4"
                          />
                          <text
                            x={built.isolatedBayBounds.x + 10}
                            y={built.isolatedBayBounds.y + 15}
                            className="atlas-bay-label"
                          >
                            UNAFFECTED / ISOLATED ({built.isolatedBayBounds.count})
                          </text>
                        </g>
                      )}
                    </svg>
                  </ViewportPortal>
                )}

                <FitViewTrigger
                  graphKey={graphKey}
                  bounds={contentBounds}
                  containerWidth={containerSize.width}
                  containerHeight={containerSize.height}
                  containerVisible={containerSize.visible}
                />
                <Background
                  variant={BackgroundVariant.Lines}
                  color="#D5DDD9"
                  bgColor="#F1F0E8"
                  gap={28}
                  lineWidth={1}
                />
                <Controls showInteractive={false} />
              </ReactFlow>
            )}

            {inspectedEdge && (
              <div className="edge-evidence-callout" role="status">
                <div className="mono edge-callout-title">
                  {inspectedEdge.from} imports {inspectedEdge.to}
                </div>
                <div className="mono edge-callout-meta">
                  Line {inspectedEdge.edge.location.line}:{inspectedEdge.edge.location.column} ·{' '}
                  {inspectedEdge.edge.location.specifier}
                  {inspectedEdge.edge.typeOnly ? ' · type-only' : ''}
                </div>
              </div>
            )}
          </div>
        </ReactFlowProvider>
      ) : (
        <div className="atlas-section" aria-label="Accessible dependency edge list">
          <div className="section-header-inline">
            <h3 className="atlas-subheading">
              Directed Dependencies ({built.edges.length})
            </h3>
            <span className="mono muted" style={{ fontSize: '0.75rem' }}>
              importer → imported
            </span>
          </div>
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
          <span className="legend-swatch legend-swatch--selected" />
          Target file
        </span>
        <span className="legend-item">
          <span className="legend-swatch legend-swatch--direct" />
          Direct importer (1 hop)
        </span>
        <span className="legend-item">
          <span className="legend-swatch legend-swatch--indirect" />
          Indirect importer / unaffected
        </span>
        <span className="legend-item">
          <span className="legend-swatch legend-swatch--cycle" />
          Circular dependency witness
        </span>
        <span className="legend-item">
          <span className="mono">---</span> Type-only edge
        </span>
      </div>
    </div>
  );
}
