import type {
  AffectedFile,
  AnalysisLimits,
  AnalysisResult,
  DirectedCycle,
  DirectedCycleStep,
  ImpactPathStep,
  ImpactResult,
  StaticDependencyEdge,
} from '../shared/types.js';
import { AnalysisError, resolveAnalysisLimits } from './errors.js';
import { compareLex, normalizeProjectPath } from './paths.js';

function edgeKey(from: string, to: string): string {
  return `${from}\0${to}`;
}

export function buildEdgeLookup(
  edges: readonly StaticDependencyEdge[],
): Map<string, StaticDependencyEdge> {
  const lookup = new Map<string, StaticDependencyEdge>();
  for (const edge of edges) {
    lookup.set(edgeKey(edge.from, edge.to), edge);
  }
  return lookup;
}

function buildAdjacency(
  nodePaths: readonly string[],
  edges: readonly StaticDependencyEdge[],
): Map<string, string[]> {
  const adj = new Map<string, string[]>();
  for (const nodePath of nodePaths) {
    adj.set(nodePath, []);
  }
  for (const edge of edges) {
    const list = adj.get(edge.from);
    if (list) {
      list.push(edge.to);
    }
  }
  for (const list of adj.values()) {
    list.sort(compareLex);
  }
  return adj;
}

function buildReverseAdjacency(
  nodePaths: readonly string[],
  edges: readonly StaticDependencyEdge[],
): Map<string, string[]> {
  const reverse = new Map<string, string[]>();
  for (const nodePath of nodePaths) {
    reverse.set(nodePath, []);
  }
  for (const edge of edges) {
    const list = reverse.get(edge.to);
    if (list) {
      list.push(edge.from);
    }
  }
  for (const list of reverse.values()) {
    list.sort(compareLex);
  }
  return reverse;
}

/**
 * Iterative Tarjan strongly connected components algorithm.
 * Avoids call-stack overflow on deep dependency chains while running in O(V + E).
 */
function findStronglyConnectedComponents(
  nodePaths: readonly string[],
  adj: Map<string, string[]>,
): string[][] {
  let nextIndex = 0;
  const indices = new Map<string, number>();
  const lowLink = new Map<string, number>();
  const onStack = new Set<string>();
  const tarjanStack: string[] = [];
  const components: string[][] = [];

  interface Frame {
    node: string;
    neighborIndex: number;
  }

  for (const root of nodePaths) {
    if (indices.has(root)) continue;

    indices.set(root, nextIndex);
    lowLink.set(root, nextIndex);
    nextIndex += 1;
    tarjanStack.push(root);
    onStack.add(root);

    const callStack: Frame[] = [{ node: root, neighborIndex: 0 }];

    while (callStack.length > 0) {
      const frame = callStack[callStack.length - 1];
      const neighbors = adj.get(frame.node) ?? [];

      if (frame.neighborIndex < neighbors.length) {
        const neighbor = neighbors[frame.neighborIndex];
        frame.neighborIndex += 1;

        if (!indices.has(neighbor)) {
          indices.set(neighbor, nextIndex);
          lowLink.set(neighbor, nextIndex);
          nextIndex += 1;
          tarjanStack.push(neighbor);
          onStack.add(neighbor);
          callStack.push({ node: neighbor, neighborIndex: 0 });
        } else if (onStack.has(neighbor)) {
          const currentLow = lowLink.get(frame.node) ?? 0;
          const neighborIdx = indices.get(neighbor) ?? 0;
          if (neighborIdx < currentLow) {
            lowLink.set(frame.node, neighborIdx);
          }
        }
      } else {
        callStack.pop();
        if (callStack.length > 0) {
          const parent = callStack[callStack.length - 1].node;
          const parentLow = lowLink.get(parent) ?? 0;
          const childLow = lowLink.get(frame.node) ?? 0;
          if (childLow < parentLow) {
            lowLink.set(parent, childLow);
          }
        }

        if (lowLink.get(frame.node) === indices.get(frame.node)) {
          const component: string[] = [];
          while (tarjanStack.length > 0) {
            const member = tarjanStack.pop()!;
            onStack.delete(member);
            component.push(member);
            if (member === frame.node) break;
          }
          component.sort(compareLex);
          components.push(component);
        }
      }
    }
  }

  return components;
}

function createEvidenceStep(edge: StaticDependencyEdge): DirectedCycleStep {
  const site = edge.sites[0];
  return {
    from: edge.from,
    to: edge.to,
    line: site ? site.line : edge.location.line,
    column: site ? site.column : edge.location.column,
    specifier: site ? site.specifier : edge.location.specifier,
    typeOnly: site ? site.typeOnly : edge.typeOnly,
  };
}

function buildCycleWitness(
  nodes: string[],
  edgeLookup: Map<string, StaticDependencyEdge>,
): DirectedCycle {
  const steps: DirectedCycleStep[] = [];
  for (let i = 0; i < nodes.length - 1; i += 1) {
    const from = nodes[i];
    const to = nodes[i + 1];
    const edge = edgeLookup.get(edgeKey(from, to));
    if (!edge) {
      throw new Error(`Internal invariant violated: missing cycle edge ${from} -> ${to}.`);
    }
    steps.push(createEvidenceStep(edge));
  }

  return {
    nodes,
    length: nodes.length - 1,
    isSelfLoop: nodes.length === 2 && nodes[0] === nodes[1],
    steps,
  };
}

export interface CycleDetectionOutput {
  cycles: DirectedCycle[];
  truncated: boolean;
  reasons: string[];
}

/**
 * Finds deterministic, real contiguous directed cycle witnesses (including self-loops).
 * Every returned cycle satisfies: nodes[0] === nodes[nodes.length - 1] and every adjacent
 * pair (nodes[i], nodes[i + 1]) is an existing directed edge in the graph.
 */
export function detectDirectedCycles(
  nodePaths: readonly string[],
  edges: readonly StaticDependencyEdge[],
  limits: AnalysisLimits,
): CycleDetectionOutput {
  const sortedNodes = [...nodePaths].sort(compareLex);
  const adj = buildAdjacency(sortedNodes, edges);
  const edgeLookup = buildEdgeLookup(edges);
  const cycles: DirectedCycle[] = [];
  const reasons: string[] = [];
  const addReason = (reason: string): void => {
    if (!reasons.includes(reason)) {
      reasons.push(reason);
    }
  };
  let truncated = false;
  let stopSearch = false;
  let stepsExplored = 0;

  // 1. Self-loops (length 1)
  for (const node of sortedNodes) {
    if (edgeLookup.has(edgeKey(node, node))) {
      if (cycles.length >= limits.maxCycles) {
        truncated = true;
        addReason(`Cycle enumeration capped at maxCycles=${limits.maxCycles}.`);
        return { cycles, truncated, reasons };
      }
      cycles.push(buildCycleWitness([node, node], edgeLookup));
    }
  }

  // 2. Multi-node cycles within each SCC (size >= 2)
  const components = findStronglyConnectedComponents(sortedNodes, adj);
  components.sort((a, b) => compareLex(a[0], b[0]));

  for (const component of components) {
    if (stopSearch) break;
    if (component.length < 2) continue;

    const componentSet = new Set(component);

    for (let startIdx = 0; startIdx < component.length; startIdx += 1) {
      if (stopSearch) break;
      const startNode = component[startIdx];

      interface CycleDfsFrame {
        node: string;
        neighborIndex: number;
      }

      // Iterative bounded DFS starting at canonical smallest node `startNode`.
      const path: string[] = [startNode];
      const inPath = new Set<string>([startNode]);
      const stack: CycleDfsFrame[] = [{ node: startNode, neighborIndex: 0 }];

      while (stack.length > 0 && !stopSearch) {
        const frame = stack[stack.length - 1];
        const neighbors = adj.get(frame.node) ?? [];

        if (frame.neighborIndex >= neighbors.length) {
          stack.pop();
          path.pop();
          inPath.delete(frame.node);
          continue;
        }

        const next = neighbors[frame.neighborIndex];
        frame.neighborIndex += 1;

        stepsExplored += 1;
        if (stepsExplored > limits.maxCycleSteps) {
          truncated = true;
          stopSearch = true;
          addReason(`Cycle search capped at maxCycleSteps=${limits.maxCycleSteps}.`);
          break;
        }

        if (!componentSet.has(next) || compareLex(next, startNode) < 0) continue;

        if (next === startNode) {
          if (path.length >= 2) {
            if (cycles.length >= limits.maxCycles) {
              truncated = true;
              stopSearch = true;
              addReason(`Cycle enumeration capped at maxCycles=${limits.maxCycles}.`);
              break;
            }
            cycles.push(buildCycleWitness([...path, startNode], edgeLookup));
          }
          continue;
        }

        if (inPath.has(next)) continue;

        if (path.length >= limits.maxCycleLength) {
          truncated = true;
          addReason(`Cycle search skipped paths longer than maxCycleLength=${limits.maxCycleLength}.`);
          continue;
        }

        path.push(next);
        inPath.add(next);
        stack.push({ node: next, neighborIndex: 0 });
      }
    }
  }

  cycles.sort((a, b) => compareLex(a.nodes.join('\0'), b.nodes.join('\0')));
  return { cycles, truncated, reasons };
}

/**
 * Computes direct and transitive reverse-import impact for a target file using reverse BFS.
 * - Never includes `targetPath` itself in `direct` or `indirect`.
 * - Guarantees `direct` and `indirect` are disjoint.
 * - Returns shortest explanation paths written in import direction: [affected, ..., target].
 */
export function computeReverseImpact(
  analysis: Pick<AnalysisResult, 'nodes' | 'edges'> &
    Partial<Pick<AnalysisResult, 'truncated' | 'truncationReasons'>>,
  targetPath: string,
  limitOverrides?: Partial<AnalysisLimits>,
): ImpactResult {
  const limits = resolveAnalysisLimits(limitOverrides);
  const normalizedTarget = normalizeProjectPath(targetPath);

  const nodePaths = analysis.nodes.map((node) => node.path);
  if (!nodePaths.includes(normalizedTarget)) {
    throw new AnalysisError(
      'FILE_NOT_FOUND',
      `Target file "${normalizedTarget}" does not exist in the analyzed graph.`,
    );
  }

  const reverseAdj = buildReverseAdjacency(nodePaths, analysis.edges);
  const edgeLookup = buildEdgeLookup(analysis.edges);

  const visited = new Set<string>([normalizedTarget]);
  const distanceMap = new Map<string, number>();
  // For each affected node, store the file it directly imports along the shortest path to target.
  const nextHopInImportDirection = new Map<string, string>();

  const queue: string[] = [normalizedTarget];
  let head = 0;
  let truncated = false;
  const truncationReasons: string[] = [];
  const addTruncationReason = (reason: string): void => {
    if (!truncationReasons.includes(reason)) {
      truncationReasons.push(reason);
    }
  };

  if (analysis.truncated) {
    const edgeCapReason = analysis.truncationReasons?.find((reason) =>
      reason.startsWith('Edge collection capped at maxEdges='),
    );
    if (edgeCapReason) {
      truncated = true;
      addTruncationReason(`Computed from an incomplete graph: ${edgeCapReason}`);
    }
  }

  let hitTraversalLimit = false;
  while (head < queue.length && !hitTraversalLimit) {
    const current = queue[head];
    head += 1;

    const currentDist = current === normalizedTarget ? 0 : (distanceMap.get(current) ?? 0);
    const importers = reverseAdj.get(current) ?? [];

    if (currentDist >= limits.maxImpactDepth) {
      if (importers.some((importer) => !visited.has(importer))) {
        truncated = true;
        hitTraversalLimit = true;
        addTruncationReason(`Reverse impact traversal capped at maxImpactDepth=${limits.maxImpactDepth}.`);
      }
      continue;
    }

    for (const importer of importers) {
      if (visited.has(importer)) continue;

      if (visited.size - 1 >= limits.maxImpactVisited) {
        truncated = true;
        hitTraversalLimit = true;
        addTruncationReason(`Reverse impact traversal capped at maxImpactVisited=${limits.maxImpactVisited}.`);
        break;
      }

      visited.add(importer);
      distanceMap.set(importer, currentDist + 1);
      nextHopInImportDirection.set(importer, current);
      queue.push(importer);
    }
  }

  const truncationReason = truncationReasons.length > 0 ? truncationReasons.join(' ') : undefined;

  const buildAffectedFile = (affectedPath: string, distance: number): AffectedFile => {
    const pathInImportDirection: string[] = [affectedPath];
    const steps: ImpactPathStep[] = [];
    let cursor = affectedPath;

    while (cursor !== normalizedTarget) {
      const next = nextHopInImportDirection.get(cursor);
      if (!next) {
        throw new Error(`Internal invariant violated: missing impact path hop from ${cursor}.`);
      }
      const edge = edgeLookup.get(edgeKey(cursor, next));
      if (!edge) {
        throw new Error(`Internal invariant violated: missing edge ${cursor} -> ${next}.`);
      }
      steps.push(createEvidenceStep(edge));
      pathInImportDirection.push(next);
      cursor = next;
    }

    return {
      path: affectedPath,
      distance,
      pathInImportDirection,
      steps,
    };
  };

  const direct: AffectedFile[] = [];
  const indirect: AffectedFile[] = [];

  for (const [filePath, distance] of distanceMap.entries()) {
    const entry = buildAffectedFile(filePath, distance);
    if (distance === 1) {
      direct.push(entry);
    } else {
      indirect.push(entry);
    }
  }

  direct.sort((a, b) => compareLex(a.path, b.path));
  indirect.sort((a, b) => a.distance - b.distance || compareLex(a.path, b.path));

  return {
    target: normalizedTarget,
    direct,
    indirect,
    directPaths: direct.map((item) => item.path),
    indirectPaths: indirect.map((item) => item.path),
    excludedSelf: true,
    truncated,
    ...(truncationReason ? { truncationReason } : {}),
    note: 'Static import evidence only; not a runtime guarantee.',
  };
}
