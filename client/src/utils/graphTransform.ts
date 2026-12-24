import dagre from '@dagrejs/dagre';
import type {
  AnalysisResult,
  DirectedCycle,
  ImpactResult,
  StaticDependencyEdge,
  SupportedLanguage,
} from '../../../shared/types';

export type GraphFilterMode = 'all' | 'neighborhood' | 'impact' | 'cycles';
export type GraphLayoutMode = 'topology' | 'atlas';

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

export interface RadialRingSpec {
  distance: number;
  radius: number;
  label: string;
  count: number;
}

export interface IsolatedBayBounds {
  x: number;
  y: number;
  width: number;
  height: number;
  count: number;
}

export interface PositionedGraphNode {
  id: string;
  label: string;
  directory: string;
  fullPath: string;
  language: SupportedLanguage;
  hasParseError: boolean;
  inCycle: boolean;
  isInActiveCycle: boolean;
  isDirectImporter: boolean;
  isIndirectImporter: boolean;
  isIsolated: boolean;
  hopDistance: number | null;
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
  layoutMode: GraphLayoutMode;
  nodes: PositionedGraphNode[];
  edges: StyledGraphEdge[];
  rings: RadialRingSpec[];
  centerPos: { x: number; y: number } | null;
  isolatedBayBounds: IsolatedBayBounds | null;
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
  layoutMode?: GraphLayoutMode;
}

export const TOPOLOGY_NODE_WIDTH = 204;
export const TOPOLOGY_NODE_HEIGHT = 56;
export const ATLAS_NODE_WIDTH = 184;
export const ATLAS_NODE_HEIGHT = 50;

const DENSE_LABEL_THRESHOLD = 18;
// Must exceed ATLAS_NODE_WIDTH (184) + horizontal breathing room so 0deg/180deg cards never clip center.
const ATLAS_BASE_RING_1 = 230;
const ATLAS_RING_STEP = 140;
const ATLAS_MIN_CARD_ARC = 228;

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

function normalizePositiveAngle(angle: number): number {
  const twoPi = Math.PI * 2;
  const mod = angle % twoPi;
  return mod < 0 ? mod + twoPi : mod;
}

/**
 * Resolves desired angles around a ring so neighboring rectangular cards remain
 * separated by at least `minAngle` radians around the full circle.
 */
function spreadCircularAngles(desiredAngles: readonly number[], radius: number): number[] {
  const count = desiredAngles.length;
  if (count === 0) return [];
  if (count === 1) return [desiredAngles[0]];

  const twoPi = Math.PI * 2;
  const minGap = Math.min(twoPi / count, ATLAS_MIN_CARD_ARC / Math.max(radius, 1));
  const sorted = desiredAngles.map(normalizePositiveAngle);

  // Start at the largest natural gap between consecutive desired angles so wrap-around avoids crowding.
  let startIdx = 0;
  let largestGap = -1;
  for (let i = 0; i < count; i += 1) {
    const nextIdx = (i + 1) % count;
    const rawGap =
      nextIdx === 0 ? sorted[0] + twoPi - sorted[count - 1] : sorted[nextIdx] - sorted[i];
    if (rawGap > largestGap) {
      largestGap = rawGap;
      startIdx = nextIdx;
    }
  }

  const ordered = new Array<number>(count);
  for (let k = 0; k < count; k += 1) {
    const srcIdx = (startIdx + k) % count;
    let angle = sorted[srcIdx];
    if (k > 0 && angle < ordered[k - 1]!) {
      angle += twoPi;
    }
    if (k > 0 && angle - ordered[k - 1]! < minGap) {
      angle = ordered[k - 1]! + minGap;
    }
    ordered[k] = angle;
  }

  // Clamp total span within [0, 2*PI - minGap] if final elements crept into startIdx.
  const first = ordered[0]!;
  const maxAllowedLast = first + twoPi - minGap;
  if (ordered[count - 1]! > maxAllowedLast) {
    let shiftBack = ordered[count - 1]! - maxAllowedLast;
    ordered[count - 1] = maxAllowedLast;
    for (let k = count - 2; k >= 0; k -= 1) {
      const targetMax = ordered[k + 1]! - minGap;
      if (ordered[k]! > targetMax) {
        ordered[k] = targetMax;
      } else {
        shiftBack = 0;
      }
    }
    void shiftBack;
  }

  const result = new Array<number>(count);
  for (let k = 0; k < count; k += 1) {
    result[(startIdx + k) % count] = ordered[k]!;
  }
  return result;
}

interface PreparedGraphContext {
  inboundCounts: Map<string, number>;
  outboundCounts: Map<string, number>;
  allCycleNodeSet: Set<string>;
  allCycleEdgeSet: Set<string>;
  activeCycle: DirectedCycle | null;
  activeCycleNodeSet: Set<string>;
  activeCycleEdgeSet: Set<string>;
  directNeighborSet: Set<string>;
  impactDirectSet: Set<string>;
  impactIndirectSet: Set<string>;
  impactDistanceByPath: Map<string, number>;
  focusedPathNodeSet: Set<string>;
  focusedPathEdgeSet: Set<string>;
  visibleNodes: AnalysisResult['nodes'];
  visibleEdges: StaticDependencyEdge[];
  styledEdges: StyledGraphEdge[];
  description: string;
  isSubsetFiltered: boolean;
  hideLabelsForDensity: boolean;
}

function prepareGraphContext(options: BuildDependencyGraphOptions): PreparedGraphContext {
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

  const activeImpact = impact && selectedFile && impact.target === selectedFile ? impact : null;
  const impactDirectSet = new Set<string>(activeImpact?.directPaths ?? []);
  const impactIndirectSet = new Set<string>(activeImpact?.indirectPaths ?? []);
  const impactDistanceByPath = new Map<string, number>();
  if (activeImpact) {
    impactDistanceByPath.set(activeImpact.target, 0);
    for (const item of activeImpact.direct) {
      impactDistanceByPath.set(item.path, item.distance);
    }
    for (const item of activeImpact.indirect) {
      impactDistanceByPath.set(item.path, item.distance);
    }
  }

  const focusedPathNodeSet = new Set<string>();
  const focusedPathEdgeSet = new Set<string>();
  if (activeImpact && highlightedImpactFile) {
    const affected =
      activeImpact.direct.find((item) => item.path === highlightedImpactFile) ??
      activeImpact.indirect.find((item) => item.path === highlightedImpactFile);
    if (affected) {
      for (const nodePath of affected.pathInImportDirection) {
        focusedPathNodeSet.add(nodePath);
      }
      for (const step of affected.steps) {
        focusedPathEdgeSet.add(edgeIdFor(step.from, step.to));
      }
    }
  }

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
    if (activeImpact) {
      visibleNodeSet = new Set<string>([
        activeImpact.target,
        ...activeImpact.directPaths,
        ...activeImpact.indirectPaths,
      ]);
      description = `Filtered to reverse-impact subgraph for ${activeImpact.target} (${visibleNodeSet.size} of ${analysis.nodes.length} files).`;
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

  const hideLabelsForDensity = !showAllLabels && visibleNodes.length > DENSE_LABEL_THRESHOLD;
  const hasFocusedPath = focusedPathEdgeSet.size > 0;
  const hasSelectedCycle = activeCycle !== null;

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
        activeImpact &&
        (impactDirectSet.has(edge.from) || impactIndirectSet.has(edge.from)) &&
        (edge.to === selectedFile ||
          impactDirectSet.has(edge.to) ||
          impactIndirectSet.has(edge.to))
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
    inboundCounts,
    outboundCounts,
    allCycleNodeSet,
    allCycleEdgeSet,
    activeCycle,
    activeCycleNodeSet,
    activeCycleEdgeSet,
    directNeighborSet,
    impactDirectSet,
    impactIndirectSet,
    impactDistanceByPath,
    focusedPathNodeSet,
    focusedPathEdgeSet,
    visibleNodes,
    visibleEdges,
    styledEdges,
    description,
    isSubsetFiltered,
    hideLabelsForDensity,
  };
}

function classifyNodeRole(path: string, selectedFile: string | null, ctx: PreparedGraphContext): GraphNodeRole {
  const hasFocusedPath = ctx.focusedPathEdgeSet.size > 0;
  const hasSelectedCycle = ctx.activeCycle !== null;

  if (hasFocusedPath) {
    if (path === selectedFile) return 'selected';
    if (ctx.focusedPathNodeSet.has(path)) {
      return ctx.impactDirectSet.has(path) ? 'impact-direct' : 'impact-indirect';
    }
    return 'dimmed';
  }
  if (hasSelectedCycle) {
    if (ctx.activeCycleNodeSet.has(path)) return 'cycle';
    if (path === selectedFile) return 'selected';
    return 'dimmed';
  }
  if (selectedFile) {
    if (path === selectedFile) return 'selected';
    if (ctx.impactDirectSet.has(path)) return 'impact-direct';
    if (ctx.impactIndirectSet.has(path)) return 'impact-indirect';
    if (ctx.directNeighborSet.has(path)) return 'direct-neighbor';
    if (ctx.allCycleNodeSet.has(path)) return 'cycle';
    return 'dimmed';
  }
  if (ctx.allCycleNodeSet.has(path)) {
    return 'cycle';
  }
  return 'default';
}

function layoutTopologyPositions(
  visibleNodes: AnalysisResult['nodes'],
  visibleEdges: StaticDependencyEdge[],
): Map<string, { x: number; y: number }> {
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
      nodesep: 44,
      ranksep: 92,
      marginx: 24,
      marginy: 24,
    });
    graph.setDefaultEdgeLabel(() => ({}));

    for (const node of connectedNodes) {
      graph.setNode(node.path, { width: TOPOLOGY_NODE_WIDTH, height: TOPOLOGY_NODE_HEIGHT });
    }
    for (const edge of visibleEdges) {
      graph.setEdge(edge.from, edge.to);
    }

    dagre.layout(graph);

    for (const node of connectedNodes) {
      const laidOut = graph.node(node.path);
      if (laidOut) {
        positions.set(node.path, {
          x: Math.round(laidOut.x - TOPOLOGY_NODE_WIDTH / 2),
          y: Math.round(laidOut.y - TOPOLOGY_NODE_HEIGHT / 2),
        });
      }
    }
  }

  let maxConnectedY = 0;
  for (const pos of positions.values()) {
    maxConnectedY = Math.max(maxConnectedY, pos.y + TOPOLOGY_NODE_HEIGHT);
  }

  const isolatedStartY = connectedNodes.length > 0 ? maxConnectedY + 52 : 24;
  const isolatedCols = Math.max(1, Math.min(4, isolatedNodes.length));
  isolatedNodes.forEach((node, idx) => {
    const col = idx % isolatedCols;
    const row = Math.floor(idx / isolatedCols);
    positions.set(node.path, {
      x: 24 + col * (TOPOLOGY_NODE_WIDTH + 32),
      y: isolatedStartY + row * (TOPOLOGY_NODE_HEIGHT + 28),
    });
  });

  return positions;
}

function layoutImpactAtlasPositions(
  visibleNodes: AnalysisResult['nodes'],
  visibleEdges: StaticDependencyEdge[],
  selectedFile: string | null,
  impactDistanceByPath: ReadonlyMap<string, number>,
): {
  positions: Map<string, { x: number; y: number }>;
  rings: RadialRingSpec[];
  centerPos: { x: number; y: number } | null;
  isolatedBayBounds: IsolatedBayBounds | null;
} {
  const positions = new Map<string, { x: number; y: number }>();
  const rings: RadialRingSpec[] = [];

  if (visibleNodes.length === 0) {
    return { positions, rings, centerPos: null, isolatedBayBounds: null };
  }

  const visiblePathSet = new Set(visibleNodes.map((n) => n.path));
  const hasCenter = Boolean(selectedFile && visiblePathSet.has(selectedFile));

  if (!hasCenter || !selectedFile) {
    // Fallback deterministic grid when no center module is active in the current visible slice.
    const cols = Math.max(1, Math.min(4, visibleNodes.length));
    visibleNodes.forEach((node, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      positions.set(node.path, {
        x: Math.round(col * (ATLAS_NODE_WIDTH + 36) - ((cols - 1) * (ATLAS_NODE_WIDTH + 36)) / 2 - ATLAS_NODE_WIDTH / 2),
        y: Math.round(row * (ATLAS_NODE_HEIGHT + 34)),
      });
    });
    return { positions, rings, centerPos: null, isolatedBayBounds: null };
  }

  // Place focused target strictly at origin (0, 0).
  positions.set(selectedFile, {
    x: -Math.round(ATLAS_NODE_WIDTH / 2),
    y: -Math.round(ATLAS_NODE_HEIGHT / 2),
  });
  const nodeCenters = new Map<string, { x: number; y: number }>([[selectedFile, { x: 0, y: 0 }]]);

  // Group visible reverse-impact dependents strictly by actual BFS hop distance.
  const ringsMap = new Map<number, string[]>();
  const unaffectedNodes: string[] = [];

  for (const node of visibleNodes) {
    if (node.path === selectedFile) continue;
    const dist = impactDistanceByPath.get(node.path);
    if (dist !== undefined && dist >= 1) {
      const list = ringsMap.get(dist) ?? [];
      list.push(node.path);
      ringsMap.set(dist, list);
    } else {
      unaffectedNodes.push(node.path);
    }
  }

  const distances = [...ringsMap.keys()].sort((a, b) => a - b);
  let prevRadius = 0;

  for (let rIdx = 0; rIdx < distances.length; rIdx += 1) {
    const distance = distances[rIdx]!;
    const group = [...(ringsMap.get(distance) ?? [])].sort(compareLex);
    const count = group.length;
    const circumferenceRadius =
      count <= 1 ? ATLAS_BASE_RING_1 : Math.ceil((count * ATLAS_MIN_CARD_ARC) / (Math.PI * 2));
    const minFromPrev = rIdx === 0 ? ATLAS_BASE_RING_1 : prevRadius + ATLAS_RING_STEP;
    const radius = Math.round(
      Math.max(minFromPrev, ATLAS_BASE_RING_1 + rIdx * ATLAS_RING_STEP, circumferenceRadius),
    );
    prevRadius = radius;

    rings.push({
      distance,
      radius,
      label: distance === 1 ? '1 HOP' : `${distance} HOPS`,
      count,
    });

    if (rIdx === 0) {
      // Offset from exact -90deg top so ring labels along the top centerline stay clear of cards.
      const baseAngle = count === 1 ? 0 : -Math.PI / 2 + 0.72;
      group.forEach((nodePath, idx) => {
        const angle = baseAngle + (idx * Math.PI * 2) / count;
        const cx = Math.round(Math.cos(angle) * radius);
        const cy = Math.round(Math.sin(angle) * radius);
        nodeCenters.set(nodePath, { x: cx, y: cy });
        positions.set(nodePath, {
          x: Math.round(cx - ATLAS_NODE_WIDTH / 2),
          y: Math.round(cy - ATLAS_NODE_HEIGHT / 2),
        });
      });
    } else {
      // Order outer-ring cards by barycenter angle toward inner-ring dependencies to reduce edge crossings.
      const candidates = group.map((nodePath, fallbackIdx) => {
        let sumCos = 0;
        let sumSin = 0;
        let linkCount = 0;
        for (const edge of visibleEdges) {
          if (edge.from === nodePath && edge.to !== nodePath) {
            const innerCenter = nodeCenters.get(edge.to);
            if (innerCenter && (innerCenter.x !== 0 || innerCenter.y !== 0)) {
              const targetAngle = Math.atan2(innerCenter.y, innerCenter.x);
              sumCos += Math.cos(targetAngle);
              sumSin += Math.sin(targetAngle);
              linkCount += 1;
            }
          }
        }
        const rawAngle =
          linkCount > 0 && (Math.abs(sumCos) > 1e-6 || Math.abs(sumSin) > 1e-6)
            ? Math.atan2(sumSin, sumCos)
            : -Math.PI / 2 + (fallbackIdx * Math.PI * 2) / count;
        return {
          path: nodePath,
          desiredAngle: normalizePositiveAngle(rawAngle),
        };
      });

      candidates.sort((a, b) => a.desiredAngle - b.desiredAngle || compareLex(a.path, b.path));
      const finalAngles = spreadCircularAngles(
        candidates.map((c) => c.desiredAngle),
        radius,
      );

      candidates.forEach((candidate, idx) => {
        const angle = finalAngles[idx]!;
        const cx = Math.round(Math.cos(angle) * radius);
        const cy = Math.round(Math.sin(angle) * radius);
        nodeCenters.set(candidate.path, { x: cx, y: cy });
        positions.set(candidate.path, {
          x: Math.round(cx - ATLAS_NODE_WIDTH / 2),
          y: Math.round(cy - ATLAS_NODE_HEIGHT / 2),
        });
      });
    }
  }

  let isolatedBayBounds: IsolatedBayBounds | null = null;
  if (unaffectedNodes.length > 0) {
    unaffectedNodes.sort(compareLex);
    const cols = Math.max(1, Math.min(4, unaffectedNodes.length));
    const colGap = 24;
    const rowGap = 22;
    const startY = prevRadius > 0 ? prevRadius + ATLAS_NODE_HEIGHT / 2 + 54 : ATLAS_NODE_HEIGHT / 2 + 58;
    const bayWidth = cols * ATLAS_NODE_WIDTH + (cols - 1) * colGap;
    const startX = -Math.round(bayWidth / 2);

    unaffectedNodes.forEach((nodePath, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      positions.set(nodePath, {
        x: startX + col * (ATLAS_NODE_WIDTH + colGap),
        y: startY + row * (ATLAS_NODE_HEIGHT + rowGap),
      });
    });

    const rows = Math.ceil(unaffectedNodes.length / cols);
    const bayHeight = rows * ATLAS_NODE_HEIGHT + (rows - 1) * rowGap;
    isolatedBayBounds = {
      x: startX - 16,
      y: startY - 26,
      width: bayWidth + 32,
      height: bayHeight + 38,
      count: unaffectedNodes.length,
    };
  }

  return {
    positions,
    rings,
    centerPos: { x: 0, y: 0 },
    isolatedBayBounds,
  };
}

function finalizeBuiltGraph(
  options: BuildDependencyGraphOptions,
  layoutMode: GraphLayoutMode,
): BuiltDependencyGraph {
  const ctx = prepareGraphContext(options);
  const { selectedFile } = options;

  const isAtlas = layoutMode === 'atlas';
  const cardWidth = isAtlas ? ATLAS_NODE_WIDTH : TOPOLOGY_NODE_WIDTH;
  const cardHeight = isAtlas ? ATLAS_NODE_HEIGHT : TOPOLOGY_NODE_HEIGHT;

  let positions: Map<string, { x: number; y: number }>;
  let rings: RadialRingSpec[] = [];
  let centerPos: { x: number; y: number } | null = null;
  let isolatedBayBounds: IsolatedBayBounds | null = null;

  if (isAtlas) {
    const atlas = layoutImpactAtlasPositions(
      ctx.visibleNodes,
      ctx.visibleEdges,
      selectedFile,
      ctx.impactDistanceByPath,
    );
    positions = atlas.positions;
    rings = atlas.rings;
    centerPos = atlas.centerPos;
    isolatedBayBounds = atlas.isolatedBayBounds;
  } else {
    positions = layoutTopologyPositions(ctx.visibleNodes, ctx.visibleEdges);
  }

  const styledNodes: PositionedGraphNode[] = ctx.visibleNodes.map((node) => {
    const pos = positions.get(node.path) ?? { x: 0, y: 0 };
    const { label, directory } = splitFilePath(node.path);
    const inbound = ctx.inboundCounts.get(node.path) ?? 0;
    const outbound = ctx.outboundCounts.get(node.path) ?? 0;
    const hopDistance = ctx.impactDistanceByPath.get(node.path) ?? null;

    return {
      id: node.path,
      label,
      directory,
      fullPath: node.path,
      language: node.language,
      hasParseError: node.hasParseError,
      inCycle: ctx.allCycleNodeSet.has(node.path),
      isInActiveCycle: ctx.activeCycleNodeSet.has(node.path),
      isDirectImporter: ctx.impactDirectSet.has(node.path),
      isIndirectImporter: ctx.impactIndirectSet.has(node.path),
      isIsolated: inbound === 0 && outbound === 0,
      hopDistance,
      role: classifyNodeRole(node.path, selectedFile, ctx),
      inboundCount: inbound,
      outboundCount: outbound,
      x: pos.x,
      y: pos.y,
      width: cardWidth,
      height: cardHeight,
    };
  });

  return {
    layoutMode,
    nodes: styledNodes,
    edges: ctx.styledEdges,
    rings,
    centerPos,
    isolatedBayBounds,
    summary: {
      mode: options.filterMode,
      totalNodes: options.analysis.nodes.length,
      visibleNodes: styledNodes.length,
      totalEdges: options.analysis.edges.length,
      visibleEdges: ctx.styledEdges.length,
      isSubsetFiltered: ctx.isSubsetFiltered,
      hideLabelsForDensity: ctx.hideLabelsForDensity,
      description: ctx.description,
    },
  };
}

export function buildDependencyGraph(options: BuildDependencyGraphOptions): BuiltDependencyGraph {
  return finalizeBuiltGraph(options, options.layoutMode ?? 'topology');
}

export function buildImpactAtlasGraph(
  options: Omit<BuildDependencyGraphOptions, 'layoutMode'>,
): BuiltDependencyGraph {
  return finalizeBuiltGraph(options, 'atlas');
}
