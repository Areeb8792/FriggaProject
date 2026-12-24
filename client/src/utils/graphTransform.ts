import dagre from '@dagrejs/dagre';
import type {
  AnalysisResult,
  DirectedCycle,
  ImpactResult,
  StaticDependencyEdge,
  SupportedLanguage,
} from '../../../shared/types';

export type GraphFilterMode = 'all' | 'neighborhood' | 'impact' | 'cycles';

export type GraphNodeRole =
  | 'selected'
  | 'direct-neighbor'
  | 'impact-direct'
  | 'impact-indirect'
  | 'cycle'
  | 'default'
  | 'dimmed';

export type GraphEdgeHighlight = 'impact-path' | 'cycle' | 'selected-incident' | 'default' | 'dimmed';

export interface GraphFilterSummary {
  mode: GraphFilterMode;
  totalNodes: number;
  visibleNodes: number;
  totalEdges: number;
  visibleEdges: number;
  isSubsetFiltered: boolean;
  hideLabelsForDensity: boolean;
  description: string;
}

export interface PositionedGraphNode {
  id: string;
  label: string;
  directory: string;
  fullPath: string;
  language: SupportedLanguage;
  hasParseError: boolean;
  inCycle: boolean;
  role: GraphNodeRole;
  inboundCount: number;
  outboundCount: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface StyledGraphEdge {
  id: string;
  from: string;
  to: string;
  edge: StaticDependencyEdge;
  highlight: GraphEdgeHighlight;
  showLabel: boolean;
  label: string;
}

export interface BuiltDependencyGraph {
  nodes: PositionedGraphNode[];
  edges: StyledGraphEdge[];
  summary: GraphFilterSummary;
}

export interface BuildDependencyGraphOptions {
  analysis: AnalysisResult;
  selectedFile: string | null;
  filterMode: GraphFilterMode;
  impact: ImpactResult | null;
  highlightedImpactFile: string | null;
  selectedCycleIndex: number | null;
  showAllLabels?: boolean;
}

const NODE_WIDTH = 228;
const NODE_HEIGHT = 64;
const DENSE_LABEL_THRESHOLD = 18;

function compareLex(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

export function edgeIdFor(from: string, to: string): string {
  return `${from}->${to}`;
}

function splitFilePath(fullPath: string): { label: string; directory: string } {
  const lastSlash = fullPath.lastIndexOf('/');
  if (lastSlash === -1) {
    return { label: fullPath, directory: '.' };
  }
  return {
    label: fullPath.slice(lastSlash + 1),
    directory: fullPath.slice(0, lastSlash),
  };
}

function getDirectedPairsForCycle(cycle: DirectedCycle): Set<string> {
  const pairs = new Set<string>();
  for (const step of cycle.steps) {
    pairs.add(edgeIdFor(step.from, step.to));
  }
  return pairs;
}

export function buildDependencyGraph(options: BuildDependencyGraphOptions): BuiltDependencyGraph {
  const {
    analysis,
    selectedFile,
    filterMode,
    impact,
    highlightedImpactFile,
    selectedCycleIndex,
    showAllLabels = false,
  } = options;

  const inboundCounts = new Map<string, number>();
  const outboundCounts = new Map<string, number>();
  for (const node of analysis.nodes) {
    inboundCounts.set(node.path, 0);
    outboundCounts.set(node.path, 0);
  }
  for (const edge of analysis.edges) {
    outboundCounts.set(edge.from, (outboundCounts.get(edge.from) ?? 0) + 1);
    inboundCounts.set(edge.to, (inboundCounts.get(edge.to) ?? 0) + 1);
  }

  const allCycleNodeSet = new Set<string>();
  const allCycleEdgeSet = new Set<string>();
  for (const cycle of analysis.cycles) {
    for (const node of cycle.nodes) allCycleNodeSet.add(node);
    for (const pair of getDirectedPairsForCycle(cycle)) allCycleEdgeSet.add(pair);
  }

  const activeCycle =
    selectedCycleIndex !== null &&
    selectedCycleIndex >= 0 &&
    selectedCycleIndex < analysis.cycles.length
      ? analysis.cycles[selectedCycleIndex]
      : null;

  const activeCycleNodeSet = new Set<string>(activeCycle ? activeCycle.nodes : []);
  const activeCycleEdgeSet = activeCycle ? getDirectedPairsForCycle(activeCycle) : new Set<string>();

  const directNeighborSet = new Set<string>();
  if (selectedFile) {
    for (const edge of analysis.edges) {
      if (edge.from === selectedFile) directNeighborSet.add(edge.to);
      if (edge.to === selectedFile) directNeighborSet.add(edge.from);
    }
  }

  const impactDirectSet = new Set<string>(impact?.directPaths ?? []);
  const impactIndirectSet = new Set<string>(impact?.indirectPaths ?? []);

  const focusedPathNodeSet = new Set<string>();
  const focusedPathEdgeSet = new Set<string>();
  if (impact && highlightedImpactFile) {
    const affected =
      impact.direct.find((item) => item.path === highlightedImpactFile) ??
      impact.indirect.find((item) => item.path === highlightedImpactFile);
    if (affected) {
      for (const nodePath of affected.pathInImportDirection) {
        focusedPathNodeSet.add(nodePath);
      }
      for (const step of affected.steps) {
        focusedPathEdgeSet.add(edgeIdFor(step.from, step.to));
      }
    }
  }

  // Determine which nodes are visible under the chosen graph view filter.
  let visibleNodeSet = new Set<string>(analysis.nodes.map((node) => node.path));
  let description = 'Showing all analyzed files and dependencies.';

  if (filterMode === 'neighborhood') {
    if (selectedFile) {
      visibleNodeSet = new Set<string>([selectedFile, ...directNeighborSet]);
      description = `Filtered to 1-hop neighborhood of ${selectedFile} (${visibleNodeSet.size} of ${analysis.nodes.length} files).`;
    } else {
      description = 'Select a file to focus its 1-hop neighborhood (showing all files).';
    }
  } else if (filterMode === 'impact') {
    if (impact) {
      visibleNodeSet = new Set<string>([
        impact.target,
        ...impact.directPaths,
        ...impact.indirectPaths,
      ]);
      description = `Filtered to reverse-impact subgraph for ${impact.target} (${visibleNodeSet.size} of ${analysis.nodes.length} files).`;
    } else if (selectedFile) {
      visibleNodeSet = new Set<string>([selectedFile, ...directNeighborSet]);
      description = `Impact data unavailable; showing 1-hop neighborhood of ${selectedFile}.`;
    } else {
      description = 'Select a file to isolate its reverse-impact graph (showing all files).';
    }
  } else if (filterMode === 'cycles') {
    if (activeCycle) {
      visibleNodeSet = new Set<string>(activeCycle.nodes);
      description = `Filtered to selected cycle witness (${visibleNodeSet.size} of ${analysis.nodes.length} files).`;
    } else if (allCycleNodeSet.size > 0) {
      visibleNodeSet = new Set<string>(allCycleNodeSet);
      description = `Filtered to circular-dependency participants (${visibleNodeSet.size} of ${analysis.nodes.length} files).`;
    } else {
      description = 'No circular dependencies detected in this report.';
    }
  }

  const visibleNodes = analysis.nodes
    .filter((node) => visibleNodeSet.has(node.path))
    .sort((a, b) => compareLex(a.path, b.path));

  const visibleEdges = analysis.edges
    .filter((edge) => {
      if (!visibleNodeSet.has(edge.from) || !visibleNodeSet.has(edge.to)) {
        return false;
      }
      if (filterMode === 'cycles' && activeCycle) {
        return activeCycleEdgeSet.has(edgeIdFor(edge.from, edge.to));
      }
      if (filterMode === 'cycles' && allCycleEdgeSet.size > 0) {
        return allCycleEdgeSet.has(edgeIdFor(edge.from, edge.to));
      }
      return true;
    })
    .sort((a, b) => compareLex(a.from, b.from) || compareLex(a.to, b.to));

  // Separate connected vs isolated nodes so isolated nodes (e.g. help.ts) align cleanly
  // in a tidy horizontal footer shelf below the connected Dagre graph.
  const connectedIds = new Set<string>();
  for (const edge of visibleEdges) {
    connectedIds.add(edge.from);
    connectedIds.add(edge.to);
  }

  const connectedNodes = visibleNodes.filter((n) => connectedIds.has(n.path));
  const isolatedNodes = visibleNodes.filter((n) => !connectedIds.has(n.path));

  const positions = new Map<string, { x: number; y: number }>();

  if (connectedNodes.length > 0) {
    const graph = new dagre.graphlib.Graph({ directed: true });
    graph.setGraph({
      rankdir: 'LR',
      nodesep: 48,
      ranksep: 96,
      marginx: 24,
      marginy: 24,
    });
    graph.setDefaultEdgeLabel(() => ({}));

    for (const node of connectedNodes) {
      graph.setNode(node.path, { width: NODE_WIDTH, height: NODE_HEIGHT });
    }
    for (const edge of visibleEdges) {
      graph.setEdge(edge.from, edge.to);
    }

    dagre.layout(graph);

    for (const node of connectedNodes) {
      const laidOut = graph.node(node.path);
      if (laidOut) {
        positions.set(node.path, {
          x: Math.round(laidOut.x - NODE_WIDTH / 2),
          y: Math.round(laidOut.y - NODE_HEIGHT / 2),
        });
      }
    }
  }

  let maxConnectedY = 0;
  for (const pos of positions.values()) {
    maxConnectedY = Math.max(maxConnectedY, pos.y + NODE_HEIGHT);
  }

  const isolatedStartY = connectedNodes.length > 0 ? maxConnectedY + 56 : 24;
  const isolatedCols = Math.max(1, Math.min(4, isolatedNodes.length));
  isolatedNodes.forEach((node, idx) => {
    const col = idx % isolatedCols;
    const row = Math.floor(idx / isolatedCols);
    positions.set(node.path, {
      x: 24 + col * (NODE_WIDTH + 36),
      y: isolatedStartY + row * (NODE_HEIGHT + 32),
    });
  });

  const hasFocusedPath = focusedPathEdgeSet.size > 0;
  const hasSelectedCycle = activeCycle !== null;

  const styledNodes: PositionedGraphNode[] = visibleNodes.map((node) => {
    const pos = positions.get(node.path) ?? { x: 0, y: 0 };
    const { label, directory } = splitFilePath(node.path);

    let role: GraphNodeRole = 'default';
    if (hasFocusedPath) {
      if (node.path === selectedFile) role = 'selected';
      else if (focusedPathNodeSet.has(node.path)) {
        role = impactDirectSet.has(node.path) ? 'impact-direct' : 'impact-indirect';
      } else {
        role = 'dimmed';
      }
    } else if (hasSelectedCycle) {
      if (activeCycleNodeSet.has(node.path)) role = 'cycle';
      else if (node.path === selectedFile) role = 'selected';
      else role = 'dimmed';
    } else if (selectedFile) {
      if (node.path === selectedFile) role = 'selected';
      else if (impactDirectSet.has(node.path)) role = 'impact-direct';
      else if (impactIndirectSet.has(node.path)) role = 'impact-indirect';
      else if (directNeighborSet.has(node.path)) role = 'direct-neighbor';
      else if (allCycleNodeSet.has(node.path)) role = 'cycle';
      else role = 'dimmed';
    } else if (allCycleNodeSet.has(node.path)) {
      role = 'cycle';
    }

    return {
      id: node.path,
      label,
      directory,
      fullPath: node.path,
      language: node.language,
      hasParseError: node.hasParseError,
      inCycle: allCycleNodeSet.has(node.path),
      role,
      inboundCount: inboundCounts.get(node.path) ?? 0,
      outboundCount: outboundCounts.get(node.path) ?? 0,
      x: pos.x,
      y: pos.y,
      width: NODE_WIDTH,
      height: NODE_HEIGHT,
    };
  });

  const hideLabelsForDensity = !showAllLabels && visibleNodes.length > DENSE_LABEL_THRESHOLD;

  const styledEdges: StyledGraphEdge[] = visibleEdges.map((edge) => {
    const id = edgeIdFor(edge.from, edge.to);
    let highlight: GraphEdgeHighlight = 'default';

    if (hasFocusedPath) {
      highlight = focusedPathEdgeSet.has(id) ? 'impact-path' : 'dimmed';
    } else if (hasSelectedCycle) {
      highlight = activeCycleEdgeSet.has(id) ? 'cycle' : 'dimmed';
    } else if (allCycleEdgeSet.has(id) && !selectedFile) {
      highlight = 'cycle';
    } else if (selectedFile) {
      if (allCycleEdgeSet.has(id) && (edge.from === selectedFile || edge.to === selectedFile)) {
        highlight = 'cycle';
      } else if (edge.from === selectedFile || edge.to === selectedFile) {
        highlight = 'selected-incident';
      } else if (
        impact &&
        (impactDirectSet.has(edge.from) || impactIndirectSet.has(edge.from)) &&
        (edge.to === selectedFile || impactDirectSet.has(edge.to) || impactIndirectSet.has(edge.to))
      ) {
        highlight = 'impact-path';
      } else {
        highlight = 'dimmed';
      }
    }

    const baseLabel = edge.typeOnly ? `type · L${edge.location.line}` : `L${edge.location.line}`;
    const label = edge.sites.length > 1 ? `${baseLabel} (${edge.sites.length}x)` : baseLabel;
    const isHighlighted =
      highlight === 'impact-path' || highlight === 'cycle' || highlight === 'selected-incident';

    return {
      id,
      from: edge.from,
      to: edge.to,
      edge,
      highlight,
      showLabel: !hideLabelsForDensity || isHighlighted,
      label,
    };
  });

  const isSubsetFiltered =
    visibleNodes.length < analysis.nodes.length || visibleEdges.length < analysis.edges.length;

  return {
    nodes: styledNodes,
    edges: styledEdges,
    summary: {
      mode: filterMode,
      totalNodes: analysis.nodes.length,
      visibleNodes: styledNodes.length,
      totalEdges: analysis.edges.length,
      visibleEdges: styledEdges.length,
      isSubsetFiltered,
      hideLabelsForDensity,
      description,
    },
  };
}
