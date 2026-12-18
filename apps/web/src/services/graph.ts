import type { GraphAccountNode, GraphLink } from "../simulation";
import type { RiskCategory } from "./alerts";
import { requestApiNext } from "./api-next";

export interface ApiGraphNode {
  id: string;
  accountRef: string;
  displayName: string;
  countryCode: string | null;
  riskScore: number | null;
  riskCategory: RiskCategory | null;
  advisoryOnly: true;
}

export interface ApiGraphEdge {
  source: string;
  sourceRef: string;
  target: string;
  targetRef: string;
  transactionCount: number;
  volume: number;
  currency: string;
  lastTransactionAt: string;
}

export interface GraphApiResponse {
  nodes: ApiGraphNode[];
  edges: ApiGraphEdge[];
  pagination: {
    limitNodes: number;
    limitEdges: number;
    offset: number;
  };
}

export interface FetchGraphParams {
  limitNodes?: number;
  limitEdges?: number;
  offset?: number;
  sinceHours?: number;
}

export async function fetchGraph(params: FetchGraphParams = {}): Promise<GraphApiResponse> {
  return requestApiNext<GraphApiResponse>("/graph", {
    query: {
      limitNodes: params.limitNodes,
      limitEdges: params.limitEdges,
      offset: params.offset,
      sinceHours: params.sinceHours,
    },
  });
}

function deterministicPosition(index: number, total: number, riskScore: number): [number, number, number] {
  if (total <= 1) {
    return [0, 0, 0];
  }
  const angle = (index / total) * Math.PI * 2;
  const radius = riskScore >= 60 ? 2.15 + (index % 2) * 0.45 : 3.25 + (index % 3) * 0.42;
  const elevation = ((index % 5) - 2) * 0.45;
  return [
    Number((Math.cos(angle) * radius).toFixed(3)),
    Number(elevation.toFixed(3)),
    Number((Math.sin(angle) * radius).toFixed(3)),
  ];
}

export function adaptGraphResponseToVisual(graph: GraphApiResponse): {
  nodes: GraphAccountNode[];
  links: GraphLink[];
} {
  if (!graph.nodes.length) {
    return { nodes: [], links: [] };
  }

  const nodeVolumeMap = new Map<string, number>();
  const outboundTargetsMap = new Map<string, string[]>();
  const hasHighEdgeMap = new Set<string>();

  for (const edge of graph.edges) {
    nodeVolumeMap.set(edge.source, (nodeVolumeMap.get(edge.source) ?? 0) + edge.volume);
    nodeVolumeMap.set(edge.target, (nodeVolumeMap.get(edge.target) ?? 0) + edge.volume);
    const targets = outboundTargetsMap.get(edge.source) ?? [];
    if (!targets.includes(edge.targetRef)) {
      targets.push(edge.targetRef);
    }
    outboundTargetsMap.set(edge.source, targets);
  }

  const highRiskNodeIds = new Set(
    graph.nodes.filter((node) => (node.riskScore ?? 0) >= 60).map((node) => node.id),
  );

  for (const edge of graph.edges) {
    if (highRiskNodeIds.has(edge.source) || highRiskNodeIds.has(edge.target)) {
      hasHighEdgeMap.add(`${edge.source}::${edge.target}`);
    }
  }

  const nodes: GraphAccountNode[] = graph.nodes.map((node, index) => {
    const score = node.riskScore ?? 12;
    const isAdvisorySuspect = score >= 60;
    const shortId = node.accountRef.replace(/^AC-/, "").slice(-4) || node.accountRef.slice(0, 4);
    return {
      id: node.accountRef,
      shortId,
      label: node.accountRef,
      holder: node.displayName,
      position: deterministicPosition(index, graph.nodes.length, score),
      riskScore: score,
      status: isAdvisorySuspect ? "elevated" : "normal",
      role: isAdvisorySuspect ? "mule" : "retail",
      velocityFlag: isAdvisorySuspect ? `${node.riskCategory ?? "Advisory"} (Risk ${score})` : null,
      balanceInr: Math.round(nodeVolumeMap.get(node.id) ?? 0),
      blockedAmountInr: 0,
      hops: outboundTargetsMap.get(node.id) ?? [],
      freezeLatencyMs: null,
    };
  });

  const links: GraphLink[] = graph.edges.map((edge, index) => {
    const isSuspectFlow = hasHighEdgeMap.has(`${edge.source}::${edge.target}`);
    return {
      id: `edge-${edge.sourceRef}-${edge.targetRef}-${edge.currency}-${index}`,
      from: edge.sourceRef,
      to: edge.targetRef,
      kind: isSuspectFlow ? "layering" : "p2p",
      active: true,
      amountInr: Math.round(edge.volume),
    };
  });

  return { nodes, links };
}
