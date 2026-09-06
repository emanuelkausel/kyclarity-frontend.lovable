export interface OrgChartRelationshipIdentity {
  id?: string | null;
  from: string;
  to: string;
  type?: string | null;
}

export interface ParallelOrgChartEdgeIdentity {
  fromId: string;
  toId: string;
}

const RELATIONSHIP_LABELS: Readonly<Record<string, readonly [string, string]>> = {
  owns: ["Besitzt", "Owns"],
  shareholder_of: ["Gesellschafter", "Shareholder"],
  ownership: ["Eigentum", "Ownership"],
  shareholding: ["Beteiligung", "Shareholding"],
  owns_share_capital: ["Kapitalbeteiligung", "Share-capital ownership"],
  general_partner_of: ["Komplementär", "General Partner"],
  limited_partner_of: ["Kommanditist", "Limited Partner"],
  managing_director_of: ["Geschäftsführer", "Managing Director"],
  director_of: ["Direktor", "Director"],
  beneficiary_of: ["Begünstigter", "Beneficiary"],
  beneficiary_of_foundation: ["Begünstigter", "Beneficiary"],
  founder_of_foundation: ["Stifter", "Founder"],
  foundation_board_member_of: ["Stiftungsvorstand", "Board Member"],
  trustee_of: ["Treuhänder", "Trustee"],
  settlor_of: ["Treugeber", "Settlor"],
  supervisory_board_member_of: ["Aufsichtsrat", "Supervisory Board"],
  controls: ["Kontrolle", "Control"],
};

/** Preserve an unknown public relationship type verbatim instead of hiding it. */
export function formatOrgChartRelationshipLabel(
  type: string | undefined,
  language: string,
): string | undefined {
  if (!type) return undefined;
  const normalizedType = type.toLowerCase();
  const pair = RELATIONSHIP_LABELS[normalizedType];
  return pair ? (language === "de" ? pair[0] : pair[1]) : type;
}

/**
 * Show both relationship semantics and economic substance. In particular,
 * `owns` and `shareholder_of` must not become identical percentage labels.
 */
export function formatOrgChartEdgeLabel(
  type: string | undefined,
  percentage: number | undefined,
  language: string,
): string | undefined {
  const typeLabel = formatOrgChartRelationshipLabel(type, language);
  const percentageLabel = percentage === undefined
    ? undefined
    : Number.isInteger(percentage)
      ? `${percentage}%`
      : `${percentage.toFixed(2)}%`;

  if (typeLabel && percentageLabel) return `${typeLabel} · ${percentageLabel}`;
  return typeLabel ?? percentageLabel;
}

/**
 * Assign centred lanes to facts sharing the same directed endpoints. A pair
 * receives -0.5/+0.5, three facts receive -1/0/+1, and an isolated fact stays
 * on lane 0. Exporters can use the lane to keep parallel labels visible.
 */
export function assignParallelOrgChartEdgeLanes<
  T extends ParallelOrgChartEdgeIdentity,
>(edges: T[]): number[] {
  const groups = new Map<string, number[]>();
  const lanes = edges.map(() => 0);

  edges.forEach((edge, index) => {
    const key = JSON.stringify([edge.fromId, edge.toId]);
    const group = groups.get(key);
    if (group) group.push(index);
    else groups.set(key, [index]);
  });

  groups.forEach((indices) => {
    const centre = (indices.length - 1) / 2;
    indices.forEach((edgeIndex, laneIndex) => {
      lanes[edgeIndex] = laneIndex - centre;
    });
  });

  return lanes;
}

/**
 * Convert centred lanes into non-overlapping label-centre offsets. Every edge
 * in an endpoint group uses that group's widest label as its lane pitch.
 */
export function assignParallelOrgChartLabelOffsets<
  T extends ParallelOrgChartEdgeIdentity,
>(edges: T[], labelWidths: number[], gap: number): number[] {
  const lanes = assignParallelOrgChartEdgeLanes(edges);
  const widestByEndpoint = new Map<string, number>();

  edges.forEach((edge, index) => {
    const key = JSON.stringify([edge.fromId, edge.toId]);
    const width = Math.max(0, labelWidths[index] ?? 0);
    widestByEndpoint.set(key, Math.max(widestByEndpoint.get(key) ?? 0, width));
  });

  return edges.map((edge, index) => {
    const key = JSON.stringify([edge.fromId, edge.toId]);
    return lanes[index] * ((widestByEndpoint.get(key) ?? 0) + Math.max(0, gap));
  });
}

/**
 * Remove only duplicate render edges with the same endpoints and relationship
 * type. Different backend relationship types remain separate facts even when
 * they connect the same entities.
 */
export function deduplicateOrgChartRelationships<
  T extends OrgChartRelationshipIdentity,
>(relationships: T[]): T[] {
  const seen = new Set<string>();

  return relationships.filter((relationship) => {
    const key = relationship.id
      ? JSON.stringify(["id", relationship.id, relationship.from, relationship.to, relationship.type ?? ""])
      : JSON.stringify(["derived", relationship.from, relationship.to, relationship.type ?? ""]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Keep every validated backend fact. Chain-derived display edges are secondary
 * and are added only where the backend did not already provide that endpoint
 * pair; this prevents a synthetic `ownership` edge from obscuring `owns` and
 * `shareholder_of` facts that legitimately share the same endpoints.
 */
export function mergeOrgChartRelationships<T extends OrgChartRelationshipIdentity>(
  backendFacts: T[],
  derivedEdges: T[],
): T[] {
  const backendEndpointPairs = new Set(
    backendFacts.map((relationship) => JSON.stringify([relationship.from, relationship.to])),
  );
  const nonDuplicatingDerivedEdges = deduplicateOrgChartRelationships(derivedEdges)
    .filter((relationship) => !backendEndpointPairs.has(
      JSON.stringify([relationship.from, relationship.to]),
    ));
  return [...backendFacts, ...nonDuplicatingDerivedEdges];
}
