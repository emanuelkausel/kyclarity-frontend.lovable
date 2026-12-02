import { useMemo, useState, useRef, useEffect, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { Building2, User, ChevronDown, ChevronUp, Users, Landmark, Download, Maximize2, FileText, Presentation, ChevronLeft, ChevronRight, ZoomIn, ZoomOut, Locate, Lock } from "lucide-react";
import { cn } from "@/lib/utils";
import { useLanguage } from "@/contexts/LanguageContext";
import { useAuth } from "@/contexts/AuthContext";
import { createDownloadGate } from "@/lib/downloadGate";
import { Button } from "@/components/ui/button";
import { toPng } from "html-to-image";
import { toast } from "sonner";
import { OrgChartStyleCustomizer, DEFAULT_ORG_CHART_STYLE, type OrgChartStyle } from "@/components/OrgChartStyleCustomizer";
import { assessUncertainty, isNoisyRelationship } from "@/lib/uncertainty";
import {
  createOrgChartPdf,
  createOrgChartPresentation,
  decodePngDimensions,
  ORG_CHART_PNG_FILE_NAME,
  saveOrgChartPdf,
  saveOrgChartPresentation,
  withTemporaryOrgChartExportState,
} from "@/lib/orgChartExport";
import {
  assignParallelOrgChartLabelOffsets,
  formatOrgChartEdgeLabel,
  formatOrgChartRelationshipLabel,
  mergeOrgChartRelationships,
} from "@/lib/orgChartRelationships";
import { UncertaintyWarning } from "@/components/UncertaintyWarning";
import { isSuspectAddress, localizeCountry } from "@/lib/resultLabels";

// Internal entity type aligned with backend contract
interface Entity {
  id: string;
  type: string;
  name: string;
  display_name?: string | null;
  canonical_name?: string;
  jurisdiction?: string | null;
  registration_number?: string | null;
  address?: string | null;
  source_file?: string | null;
  page?: number | null;
  evidence_text?: string;
  confidence?: string;
  [key: string]: unknown;
}

// Helper to extract display info from backend entity
const getEntityInfo = (entity: Entity) => {
  return {
    name: entity.display_name || entity.name || "",
    jurisdiction: entity.jurisdiction || undefined,
    // Company seat comes only from the explicit registered seat field; the
    // jurisdiction (country) is never presented as a seat or residence.
    seat: typeof entity.registered_seat === "string" && entity.registered_seat ? entity.registered_seat : undefined,
    registrationNumber: entity.registration_number || undefined,
    address: typeof entity.address === "string" ? entity.address : undefined,
  };
};

interface Relationship {
  type: string;
  from: string;
  to: string;
  from_entity_id?: string | null;
  to_entity_id?: string | null;
  percentage?: number | string;
  ownership_percent?: number | null;
  ownership_basis?: string;
  attributes?: {
    ownership_pct?: number;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

interface UboAnalysisView {
  ubo_resolution_status?: "determined" | "partial" | "unresolved" | "fallback_candidate" | "historical_only" | "not_applicable";
  ubo_list?: Array<{
    entity_id?: string | null;
    ubo_entity_id?: string | null;
    person_name?: string | null;
    canonical_name?: string | null;
  }>;
  chains?: Array<{
    chain_type?: string | null;
    basis?: string | null;
    ubo_name?: string | null;
    path?: string[];
    effective_ownership_percent?: number | null;
    links?: Array<{
      from: string;
      to: string;
      relationship_type?: string;
      ownership_percentage?: number;
    }>;
  }>;
  ownership_ubos?: unknown[];
  control_ubos?: unknown[];
  foundation_ubos?: unknown[];
  fallback_ubos?: unknown[];
}

interface OrgChartData {
  entities: unknown[];
  relationships: unknown[];
  ubo_analysis?: UboAnalysisView | null;
  graph?: { target_entity_id?: string | null };
  historicalSourceDocumentIds?: string[];
}

interface OrgChartProps {
  data: OrgChartData | null;
  severity?: import("@/lib/quality").Severity;
}

interface OwnershipLink {
  fromId: string;
  toId: string;
  percentage?: number;
  relationType?: string;
  uncertain?: boolean;
  historical?: boolean;
}

interface Level {
  entityIds: string[];
  label?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export const OrgChart = ({ data, severity = "normal" }: OrgChartProps) => {
  const { t, language } = useLanguage();
  const { user, isAdmin } = useAuth();
  const navigate = useNavigate();
  const downloadGate = createDownloadGate({ isAuthenticated: !!user, isAdmin, language, navigate });
  const downloadsLocked = !user && !isAdmin;
  const [expandedNodes, setExpandedNodes] = useState<Set<string>>(new Set());
  const [allExpanded, setAllExpanded] = useState(true);
  const chartRef = useRef<HTMLDivElement>(null);
  const currentDataRef = useRef(data);
  currentDataRef.current = data;
  const [chartStyle, setChartStyle] = useState<OrgChartStyle>({ ...DEFAULT_ORG_CHART_STYLE });
  const [safeModeActive, setSafeModeActive] = useState(false);

  // P0 — Strict uncertainty guard. If backend signals ambiguity / low
  // confidence / noisy chart survivors, we MUST NOT render a clean graph.
  const uncertainty = useMemo(
    () => assessUncertainty(data as unknown as Parameters<typeof assessUncertainty>[0]),
    [data],
  );
  const blockClean = uncertainty.block;
  const renderSafeMode = blockClean && safeModeActive;
  const uncertaintyActive = blockClean; // affects edge styling regardless

  const { levels, ownershipLinks, entityMap, uboIds, ownershipConnectionCount } = useMemo(() => {
    if (!data) return { levels: [], ownershipLinks: [], entityMap: new Map(), uboIds: new Set<string>(), ownershipConnectionCount: 0 };

    // Current public DTO fields are nullable. Keep the validated raw contract
    // untouched and derive a render-only view with stable, non-empty endpoints.
    const entities: Entity[] = data.entities.flatMap((candidate) => {
      if (!isRecord(candidate)) return [];
      const id = typeof candidate.id === "string" ? candidate.id.trim() : "";
      if (!id) return [];
      const displayName =
        typeof candidate.display_name === "string" && candidate.display_name.trim()
          ? candidate.display_name
          : typeof candidate.name === "string" && candidate.name.trim()
            ? candidate.name
            : typeof candidate.canonical_name === "string" && candidate.canonical_name.trim()
              ? candidate.canonical_name
              : id;
      return [{ ...candidate, id, name: displayName, type: typeof candidate.type === "string" ? candidate.type : "" }];
    });
    const relationships: Relationship[] = data.relationships.flatMap((candidate) => {
      if (!isRecord(candidate)) return [];
      const from =
        typeof candidate.from === "string" && candidate.from.trim()
          ? candidate.from
          : typeof candidate.from_entity_id === "string"
            ? candidate.from_entity_id
            : "";
      const to =
        typeof candidate.to === "string" && candidate.to.trim()
          ? candidate.to
          : typeof candidate.to_entity_id === "string"
            ? candidate.to_entity_id
            : "";
      const type = typeof candidate.type === "string" ? candidate.type : "";
      return from && to && type ? [{ ...candidate, from, to, type }] : [];
    });

    const entityMap = new Map<string, Entity>();
    entities.forEach((e) => entityMap.set(e.id, e));

    // Build name-to-ID lookup for resolving name-based relationship references
    // The backend may send entity names in from/to fields instead of IDs
    const nameToId = new Map<string, string>();
    entities.forEach((e) => {
      if (e.name) {
        const nameLower = e.name.toLowerCase().trim();
        nameToId.set(nameLower, e.id);
      }
      // Also index by canonical_name if available
      const canonical = e.canonical_name;
      if (canonical) {
        nameToId.set(canonical.toLowerCase().trim(), e.id);
      }
    });

    // Resolve a from/to value to an entity ID
    // Prefer from_entity_id/to_entity_id (stable IDs from backend), fall back to name resolution
    const resolveEntityRef = (ref: string, stableId?: string | null): string => {
      // Use stable entity ID if provided and it maps to a known entity
      if (stableId && entityMap.has(stableId)) return stableId;
      if (entityMap.has(ref)) return ref;
      const byName = nameToId.get(ref.toLowerCase().trim());
      if (byName) return byName;
      return ref; // fallback to original value
    };

    // Find ownership relationships
    const isOwnershipType = (type: string) => {
      const t = (type || "").toLowerCase();
      return (
        t === "ownership" ||
        t === "owns" ||
        t === "shareholding" ||
        t === "shareholder_of" ||
        t === "owns_share_capital" ||
        t === "general_partner_of" ||
        t === "limited_partner_of" ||
        t === "beneficiary_of" ||
        t === "beneficiary_of_foundation" ||
        t === "founder_of_foundation" ||
        t === "foundation_board_member_of" ||
        t === "trustee_of" ||
        t === "settlor_of" ||
        t === "controls" ||
        t.includes("ownership") ||
        t.includes("owns") ||
        t.includes("shareholder") ||
        t.includes("shareholding") ||
        t.includes("partner")
      );
    };

    const ownershipRels = relationships
      .filter((r) => {
        // Skip self-referencing and non-structural relationships
        if (r.from_entity_id && r.to_entity_id && r.from_entity_id === r.to_entity_id) return false;
        const rt = (r.type || "").toLowerCase();
        if (rt === "registered_at" || rt === "mentioned_in" || rt === "other_role") return false;
        return isOwnershipType(rt);
      })
      .map((r) => {
        const attrs = r.attributes || {};
        const computed = (attrs.computed || {}) as Record<string, unknown>;
        const rawPct = r.percentage ?? r.ownership_percent;
        // Use only backend-provided percentages — no client-side inference
        const ownershipPct = (typeof rawPct === 'number' ? rawPct : null) ?? 
                           (typeof attrs.ownership_pct === 'number' ? attrs.ownership_pct : null) ?? 
                           (typeof computed.ownership_pct === 'number' ? computed.ownership_pct : null) ?? 
                           undefined;
        return {
          ...r,
          from: resolveEntityRef(r.from, r.from_entity_id),
          to: resolveEntityRef(r.to, r.to_entity_id),
          percentage: ownershipPct,
        };
      });

    // Merge ownership chains from ubo_analysis
    const ownershipRelsFromAnalysis =
      data.ubo_analysis?.chains
        ?.filter((c) => {
          const chainType = (c.chain_type || c.basis || "").toLowerCase();
          return chainType.includes("ownership") || chainType.includes("direct") || chainType.includes("indirect");
        })
        .flatMap((c) => {
          // New format: path-based chains (allow null percentage)
          if (c.path && c.path.length >= 2) {
            const links: { type: string; from: string; to: string; percentage: number | undefined }[] = [];
            for (let i = 0; i < c.path.length - 1; i++) {
              links.push({
                type: "ownership",
                from: resolveEntityRef(c.path[i]),
                to: resolveEntityRef(c.path[i + 1]),
                percentage: i === 0 && typeof c.effective_ownership_percent === "number" ? c.effective_ownership_percent : undefined,
              });
            }
            return links;
          }
          // Old format: links-based chains
          return (c.links || [])
            .map((l) => ({
              type: l.relationship_type || "ownership",
              from: resolveEntityRef(l.from),
              to: resolveEntityRef(l.to),
              percentage: typeof l.ownership_percentage === "number" ? l.ownership_percentage : undefined,
            }));
        }) ?? [];

    // Deduplicate only identical render edges. Relationship type is part of the
    // identity: e.g. `owns` and `shareholder_of` must remain distinct facts.
    const allOwnershipRels = mergeOrgChartRelationships<Relationship>(
      ownershipRels,
      ownershipRelsFromAnalysis,
    );

    // Create placeholder entities for missing IDs — only if ref wasn't resolved to a known entity
    // Use the raw reference string as name (don't mangle it)
    allOwnershipRels.forEach((rel) => {
      if (!entityMap.has(rel.from)) {
        entityMap.set(rel.from, {
          id: rel.from,
          type: "unknown",
          name: rel.from,
        });
      }
      if (!entityMap.has(rel.to)) {
        entityMap.set(rel.to, {
          id: rel.to,
          type: "unknown",
          name: rel.to,
        });
      }
    });

    // Find UBOs — only use stable IDs from backend, no client-side name matching
    const uboRels = relationships.filter((r) => r.type === "ubo_of");
    const uboIds = new Set(uboRels.map((r) => resolveEntityRef(r.from)));
    (data.ubo_analysis?.ubo_list || []).forEach((ubo) => {
      const id = (ubo.ubo_entity_id || ubo.entity_id || "").toString();
      if (id && entityMap.has(id)) uboIds.add(id);
    });

    // Build ownership links (normalized)
    const historicalDocumentIds = new Set(data.historicalSourceDocumentIds ?? []);
    const ownershipLinks: OwnershipLink[] = allOwnershipRels.map((r) => {
      let pct: number | undefined;
      if (typeof r.percentage === 'number') {
        pct = r.percentage;
      } else if (typeof r.percentage === 'string') {
        const parsed = parseFloat(r.percentage);
        if (!isNaN(parsed)) pct = parsed;
      }
      return {
        fromId: r.from,
        toId: r.to,
        percentage: pct,
        relationType: r.type,
        uncertain: isNoisyRelationship(r as Record<string, unknown>),
        historical: typeof r.source_document_id === "string" && historicalDocumentIds.has(r.source_document_id),
      };
    });


    // Build DAG levels with UBOs at the top (hierarchical structure)
    // Level 0 = UBOs (Ultimate Beneficial Owners)
    // Level 1 = Entities directly owned by UBOs
    // Level N = Entities owned by entities in Level N-1
    
    const ownedBy = new Map<string, Set<string>>(); // toId -> Set of fromIds
    const owns = new Map<string, Set<string>>(); // fromId -> Set of toIds
    const allEntityIds = new Set<string>();

    ownershipLinks.forEach((link) => {
      allEntityIds.add(link.fromId);
      allEntityIds.add(link.toId);
      
      if (!ownedBy.has(link.toId)) {
        ownedBy.set(link.toId, new Set());
      }
      ownedBy.get(link.toId)!.add(link.fromId);

      if (!owns.has(link.fromId)) {
        owns.set(link.fromId, new Set());
      }
      owns.get(link.fromId)!.add(link.toId);
    });

    // Include companies/persons that appear in role relationships (e.g. managing_director_of)
    // but lack ownership edges — otherwise standalone structures (e.g. a company with only
    // a managing director and no shareholders) would be hidden entirely.
    const roleEdgeTypes = new Set([
      "managing_director_of", "director_of", "board_member_of",
      "supervisory_board_member_of", "foundation_board_member_of",
      "trustee_of", "settlor_of", "beneficiary_of", "beneficiary_of_foundation",
      "founder_of_foundation", "controls",
    ]);
    relationships.forEach((r) => {
      const rt = (r.type || "").toLowerCase();
      if (!roleEdgeTypes.has(rt)) return;
      const fromId = (r.from_entity_id as string) || r.from;
      const toId = (r.to_entity_id as string) || r.to;
      if (entityMap.has(fromId)) allEntityIds.add(fromId);
      if (entityMap.has(toId)) allEntityIds.add(toId);
    });

    // Build hierarchical levels — no client-side graph type classification
    const levels: Level[] = [];
    const assigned = new Set<string>();

    // Use backend-provided target entity only — no fallback guessing
    const targetEntityId: string | null = data.graph?.target_entity_id || null;

    // Root entities: those with no incoming ownership edges
    const rootEntities = Array.from(allEntityIds).filter(
      (id) => !ownedBy.has(id) || ownedBy.get(id)!.size === 0
    );

    // If backend provides target, use its direct owners as top level
    const directOwners = targetEntityId ? Array.from(ownedBy.get(targetEntityId) || []) : [];
    const topLevel = directOwners.length > 0
      ? [...directOwners, ...rootEntities.filter((id) => !directOwners.includes(id))]
      : rootEntities;

    if (topLevel.length > 0) {
      // Simple neutral label — no client-side graph type interpretation
      const topLabel = language === "de" ? "Eigentümer" : "Owners";
      levels.push({ entityIds: topLevel, label: topLabel });
      topLevel.forEach((id) => assigned.add(id));
    }

    // Build remaining levels via BFS (owned entities)
    let currentLevelIds = [...topLevel];

    while (currentLevelIds.length > 0) {
      const nextLevel: string[] = [];
      
      currentLevelIds.forEach((id) => {
        const children = owns.get(id) || new Set();
        children.forEach((childId) => {
          // Only add to next level if all owners are already assigned
          const owners = ownedBy.get(childId) || new Set();
          const allOwnersAssigned = Array.from(owners).every((ownerId) => assigned.has(ownerId));
          if (allOwnersAssigned && !assigned.has(childId) && !nextLevel.includes(childId)) {
            nextLevel.push(childId);
          }
        });
      });

      if (nextLevel.length > 0) {
        // Determine label based on level position - skip "Direktbeteiligungen"
        const levelLabel = levels.length === 2 ? "Unterbeteiligungen" : 
                          levels.length > 2 ? `Ebene ${levels.length}` : undefined;
        levels.push({ entityIds: nextLevel, label: levelLabel });
        nextLevel.forEach((id) => assigned.add(id));
      }
      
      currentLevelIds = nextLevel;
    }

    // Handle any remaining entities (cycles or disconnected)
    const remaining = Array.from(allEntityIds).filter((id) => !assigned.has(id));
    if (remaining.length > 0) {
      levels.push({ entityIds: remaining, label: "Weitere Entitäten" });
    }

    return { levels, ownershipLinks, entityMap, uboIds, ownershipConnectionCount: allOwnershipRels.length };
  }, [data, language]);

  // Detect connected components (separate structures) for multi-page rendering
  const graphs = useMemo(() => {
    if (levels.length === 0) return [{ levels, ownershipLinks, entityIds: new Set<string>() }];

    const allIds = new Set<string>();
    levels.forEach((l) => l.entityIds.forEach((id) => allIds.add(id)));

    // Build undirected adjacency from ownership AND role edges, so a company that
    // is only connected to its managing director (no shareholders) still groups
    // with that person into a single component.
    const adj = new Map<string, Set<string>>();
    allIds.forEach((id) => adj.set(id, new Set()));
    const addEdge = (a: string, b: string) => {
      if (!allIds.has(a) || !allIds.has(b)) return;
      if (!adj.has(a)) adj.set(a, new Set());
      if (!adj.has(b)) adj.set(b, new Set());
      adj.get(a)!.add(b);
      adj.get(b)!.add(a);
    };
    ownershipLinks.forEach((link) => addEdge(link.fromId, link.toId));
    const roleTypesForGrouping = new Set([
      "managing_director_of", "director_of", "board_member_of",
      "supervisory_board_member_of", "foundation_board_member_of",
      "trustee_of", "settlor_of", "beneficiary_of", "beneficiary_of_foundation",
      "founder_of_foundation", "controls",
    ]);
    (data?.relationships || []).forEach((r) => {
      if (!isRecord(r)) return;
      const rt = typeof r.type === "string" ? r.type.toLowerCase() : "";
      if (!roleTypesForGrouping.has(rt)) return;
      const fromId = typeof r.from_entity_id === "string"
        ? r.from_entity_id
        : typeof r.from === "string" ? r.from : "";
      const toId = typeof r.to_entity_id === "string"
        ? r.to_entity_id
        : typeof r.to === "string" ? r.to : "";
      addEdge(fromId, toId);
    });

    // BFS to find connected components
    const visited = new Set<string>();
    const components: Set<string>[] = [];

    allIds.forEach((id) => {
      if (visited.has(id)) return;
      const component = new Set<string>();
      const queue = [id];
      while (queue.length > 0) {
        const current = queue.shift()!;
        if (visited.has(current)) continue;
        visited.add(current);
        component.add(current);
        adj.get(current)?.forEach((neighbor) => {
          if (!visited.has(neighbor) && allIds.has(neighbor)) queue.push(neighbor);
        });
      }
      if (component.size > 0) components.push(component);
    });

    if (components.length <= 1) {
      return [{ levels, ownershipLinks, entityIds: allIds }];
    }

    // Sort components by size (largest first)
    components.sort((a, b) => b.size - a.size);

    return components.map((compIds) => ({
      levels: levels
        .map((l) => ({ ...l, entityIds: l.entityIds.filter((id) => compIds.has(id)) }))
        .filter((l) => l.entityIds.length > 0),
      ownershipLinks: ownershipLinks.filter((l) => compIds.has(l.fromId) || compIds.has(l.toId)),
      entityIds: compIds,
    }));
  }, [levels, ownershipLinks, data]);

  const [currentGraphIndex, setCurrentGraphIndex] = useState(0);

  const safeIndex = Math.min(currentGraphIndex, graphs.length - 1);
  const currentGraph = graphs[safeIndex] || graphs[0];
  const currentLevels = useMemo(() => currentGraph?.levels ?? [], [currentGraph]);
  const currentLinks = useMemo(() => currentGraph?.ownershipLinks ?? [], [currentGraph]);

  // Get a label for the current graph (use the most prominent entity name)
  const getGraphLabel = useCallback(
    (graph: typeof graphs[0], idx: number) => {
      if (!graph || graph.levels.length === 0) return `${language === "de" ? "Struktur" : "Structure"} ${idx + 1}`;
      // Find the "target" entity — the one with most incoming links, or first company
      const companyIds = graph.levels
        .flatMap((l) => l.entityIds)
        .filter((id) => {
          const e = entityMap.get(id);
          if (!e) return false;
          const t = (e.type || "").toLowerCase();
          return t !== "person" && t !== "natural_person" && t !== "individual";
        });
      const targetId = companyIds[companyIds.length - 1] || graph.levels[0]?.entityIds[0];
      const entity = targetId ? entityMap.get(targetId) : undefined;
      return entity ? (entity.display_name || entity.name) : `${language === "de" ? "Struktur" : "Structure"} ${idx + 1}`;
    },
    [entityMap, language],
  );

  // Get all node IDs for expand/collapse (scoped to current graph)
  const allNodeIds = useMemo(() => {
    return currentLevels.flatMap((level) => level.entityIds);
  }, [currentLevels]);

  // Auto-expand all nodes on initial load
  useEffect(() => {
    if (allNodeIds.length > 0 && expandedNodes.size === 0) {
      setExpandedNodes(new Set(allNodeIds));
    }
  }, [allNodeIds, expandedNodes.size]);

  const toggleNode = (nodeId: string) => {
    setExpandedNodes((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) {
        next.delete(nodeId);
      } else {
        next.add(nodeId);
      }
      return next;
    });
  };

  const toggleExpandAll = () => {
    if (allExpanded) {
      setExpandedNodes(new Set());
    } else {
      setExpandedNodes(new Set(allNodeIds));
    }
    setAllExpanded(!allExpanded);
  };

  const handleDownload = downloadGate(async () => {
    if (!chartRef.current) return;

    try {
      const chartElement = chartRef.current;
      const exportData = data;
      const dataUrl = await withTemporaryOrgChartExportState({
        currentExpandedNodes: expandedNodes,
        allNodeIds,
        currentZoom: zoom,
        currentPan: pan,
        setExpandedNodes,
        setZoom,
        setPan,
        isCurrent: () => currentDataRef.current === exportData,
        action: async () => {
          const rect = chartElement.getBoundingClientRect();
          const PAD = 30;
          return toPng(chartElement, {
            backgroundColor: "#ffffff",
            pixelRatio: 2,
            skipFonts: true,
            width: Math.ceil(rect.width) + PAD * 2,
            height: Math.ceil(rect.height) + PAD * 2,
            style: {
              transform: `translate(${PAD}px, ${PAD}px)`,
              transformOrigin: "0 0",
            },
          });
        },
      });

      const link = document.createElement("a");
      link.download = ORG_CHART_PNG_FILE_NAME;
      link.href = dataUrl;
      link.click();

      toast.success(t.orgChart.downloadSuccess || "Download erfolgreich!");
    } catch {
      console.error("Image export failed");
      toast.error(t.orgChart.downloadError || "Fehler beim Download");
    }
  });

  const handleExportPDF = downloadGate(async () => {
    if (!chartRef.current) return;

    try {
      const chartElement = chartRef.current;
      const exportData = data;
      const dataUrl = await withTemporaryOrgChartExportState({
        currentExpandedNodes: expandedNodes,
        allNodeIds,
        currentZoom: zoom,
        currentPan: pan,
        setExpandedNodes,
        setZoom,
        setPan,
        isCurrent: () => currentDataRef.current === exportData,
        action: async () => {
          const rect = chartElement.getBoundingClientRect();
          const PAD = 40;
          return toPng(chartElement, {
            backgroundColor: "#ffffff",
            pixelRatio: 3,
            skipFonts: true,
            width: Math.ceil(rect.width) + PAD * 2,
            height: Math.ceil(rect.height) + PAD * 2,
            style: {
              background: "#ffffff",
              transform: `translate(${PAD}px, ${PAD}px)`,
              transformOrigin: "0 0",
            },
          });
        },
      });

      const dimensions = await decodePngDimensions(dataUrl);
      const pdf = createOrgChartPdf(dataUrl, dimensions.width, dimensions.height);
      saveOrgChartPdf(pdf);

      toast.success(language === "de" ? "PDF exportiert!" : "PDF exported!");
    } catch {
      console.error("PDF export failed");
      toast.error(language === "de" ? "Fehler beim PDF-Export" : "Error exporting PDF");
    }
  });

  const handleExportPPT = downloadGate(async () => {
    if (!data || levels.length === 0) return;

    try {
      const { presentation, slide } = createOrgChartPresentation();

      // Calculate positions for entities - more generous spacing
      const slideWidth = 13.33;
      const cardWidth = 3.5;
      const cardGap = 0.5;
      let currentY = 0.3;

      // Store positions for drawing connectors
      const entityPosMap = new Map<string, { x: number; y: number; w: number; h: number }>();

      // Add level labels and entity boxes for each level
      levels.forEach((level, levelIndex) => {
        // Add level label
        if (level.label) {
          slide.addShape("roundRect", {
            x: (slideWidth - 3.5) / 2,
            y: currentY,
            w: 3.5,
            h: 0.35,
            fill: { color: "F8FAFC" },
            line: { color: "E2E8F0", width: 1 },
            rectRadius: 0.15,
          });
          slide.addText(level.label.toUpperCase(), {
            x: (slideWidth - 3.5) / 2,
            y: currentY,
            w: 3.5,
            h: 0.35,
            fontSize: 8,
            bold: true,
            align: "center",
            valign: "middle",
            color: "64748B",
          });
          currentY += 0.5;
        }

        // Calculate card heights based on content
        const cardHeights: number[] = [];
        level.entityIds.forEach((entityId) => {
          const entity = entityMap.get(entityId);
          if (!entity) {
            cardHeights.push(1);
            return;
          }
          const info = getEntityInfo(entity);
          const eType = String(entity.type || "").toLowerCase();
          const eIsPerson = eType === "person" || eType === "natural_person" || eType === "individual";
          let lineCount = 1; // Name
          if (eIsPerson) {
            if (info.address) lineCount++;
          } else {
            if (info.seat) lineCount++;
            if (info.jurisdiction) lineCount++;
            if (info.registrationNumber) lineCount++;
            if (info.address) lineCount++;
          }
          cardHeights.push(Math.max(0.8, 0.5 + lineCount * 0.18));
        });
        const maxCardHeight = Math.max(...cardHeights, 0.8);

        const totalWidth = level.entityIds.length * cardWidth + (level.entityIds.length - 1) * cardGap;
        const startX = (slideWidth - totalWidth) / 2;

        level.entityIds.forEach((entityId, entityIndex) => {
          const entity = entityMap.get(entityId);
          if (!entity) return;

          const x = startX + entityIndex * (cardWidth + cardGap);
          const y = currentY;
          const cardHeight = cardHeights[entityIndex];
          entityPosMap.set(entityId, { x, y, w: cardWidth, h: cardHeight });

          const entityType = String(entity.type || "").toLowerCase();
          const isPerson = entityType === "person" || entityType === "natural_person" || entityType === "individual";
          const isFoundation = entity.name.toLowerCase().includes("stiftung") || entityType === "foundation";
          const isUBO = hasConfirmedUbos && uboIds.has(entity.id);

          // Determine colors
          let fillColor = "FFFFFF";
          let borderColor = "E5E7EB";
          if (isPerson) {
            fillColor = "F9FAFB";
            borderColor = "D1D5DB";
          }
          if (isUBO) {
            borderColor = "6366F1";
          }

          // Add the card shape with rounded corners
          slide.addShape("roundRect", {
            x,
            y,
            w: cardWidth,
            h: cardHeight,
            fill: { color: fillColor },
            line: { color: borderColor, width: isUBO ? 2 : 1 },
            rectRadius: 0.1,
          });

          // Build content lines
          const info = getEntityInfo(entity);
          let textY = y + 0.12;
          const leftMargin = x + 0.5;
          const textWidth = cardWidth - 0.6;

          // Icon circle
          slide.addShape("ellipse", {
            x: x + 0.12,
            y: y + 0.12,
            w: 0.3,
            h: 0.3,
            fill: { color: "F3F4F6" },
            line: { color: "E5E7EB", width: 0.5 },
          });
          slide.addText(isPerson ? "P" : "U", {
            x: x + 0.12,
            y: y + 0.12,
            w: 0.3,
            h: 0.3,
            fontSize: 9,
            align: "center",
            valign: "middle",
            color: "6B7280",
          });

          // Entity name
          slide.addText(entity.name, {
            x: leftMargin,
            y: textY,
            w: textWidth - 0.5,
            h: 0.25,
            fontSize: 11,
            bold: true,
            color: "1F2937",
          });

          // UBO badge
          if (isUBO) {
            slide.addShape("roundRect", {
              x: x + cardWidth - 0.55,
              y: textY + 0.02,
              w: 0.4,
              h: 0.2,
              fill: { color: "6366F1" },
              rectRadius: 0.05,
            });
            slide.addText("UBO", {
              x: x + cardWidth - 0.55,
              y: textY + 0.02,
              w: 0.4,
              h: 0.2,
              fontSize: 7,
              bold: true,
              align: "center",
              valign: "middle",
              color: "FFFFFF",
            });
          }

          textY += 0.25;

          // Helper to add info line
          const addInfoLine = (label: string, value: string) => {
            slide.addText(`${label}: ${value}`, {
              x: leftMargin,
              y: textY,
              w: textWidth,
              h: 0.18,
              fontSize: 8,
              color: "6B7280",
            });
            textY += 0.18;
          };

          // Add visible info — person vs company
          if (isPerson) {
            if (info.address) addInfoLine("Adresse", info.address);
          } else {
            if (info.seat) addInfoLine("Sitz", info.seat);
            if (info.jurisdiction) addInfoLine("Rechtsordnung", info.jurisdiction);
            if (info.registrationNumber) addInfoLine("Reg.", info.registrationNumber);
            if (info.address) addInfoLine("Adresse", info.address);
          }
        });

        currentY += maxCardHeight + 0.4;
      });

      // Add connectors (vertical lines with arrows) for ownership relationships
      const pptLabelTexts = ownershipLinks.map((link) => {
        const label = formatOrgChartEdgeLabel(link.relationType, link.percentage, language);
        return link.historical
          ? `${label ? `${label} · ` : ""}${language === "de" ? "historisch" : "historical"}`
          : label;
      });
      const pptLabelWidths = pptLabelTexts.map((label) =>
        label ? Math.max(0.7, label.length * 0.08 + 0.2) : 0
      );
      const pptLabelOffsets = assignParallelOrgChartLabelOffsets(
        ownershipLinks,
        pptLabelWidths,
        0.16,
      );
      ownershipLinks.forEach((link, linkIndex) => {
        const fromPos = entityPosMap.get(link.fromId);
        const toPos = entityPosMap.get(link.toId);

        if (fromPos && toPos) {
          const fromCenterX = fromPos.x + fromPos.w / 2;
          const fromBottomY = fromPos.y + fromPos.h;
          const toCenterX = toPos.x + toPos.w / 2;
          const toTopY = toPos.y;

          // Only draw if there's vertical space
          if (toTopY > fromBottomY) {
            // Draw vertical line from bottom of from-entity to top of to-entity
            // Use a simple approach: vertical line down, then horizontal if needed, then vertical to target
            
            const midY = (fromBottomY + toTopY) / 2;
            
            if (Math.abs(fromCenterX - toCenterX) < 0.1) {
              // Straight vertical line
              slide.addShape("line", {
                x: fromCenterX,
                y: fromBottomY,
                w: 0,
                h: toTopY - fromBottomY - 0.1,
                line: { color: "6366F1", width: 2, endArrowType: "triangle" },
              });
            } else {
              // Elbow connector: vertical down, horizontal, vertical down
              // First vertical segment
              slide.addShape("line", {
                x: fromCenterX,
                y: fromBottomY,
                w: 0,
                h: midY - fromBottomY,
                line: { color: "6366F1", width: 2 },
              });
              // Horizontal segment
              slide.addShape("line", {
                x: Math.min(fromCenterX, toCenterX),
                y: midY,
                w: Math.abs(toCenterX - fromCenterX),
                h: 0,
                line: { color: "6366F1", width: 2 },
              });
              // Second vertical segment with arrow
              slide.addShape("line", {
                x: toCenterX,
                y: midY,
                w: 0,
                h: toTopY - midY - 0.1,
                line: { color: "6366F1", width: 2, endArrowType: "triangle" },
              });
            }

            // Add label (percentage or relationship type)
            const pptLabelText = pptLabelTexts[linkIndex];
            if (pptLabelText) {
              const labelW = pptLabelWidths[linkIndex];
              const unclampedLabelX = (fromCenterX + toCenterX) / 2
                - labelW / 2
                + (pptLabelOffsets[linkIndex] ?? 0);
              const labelX = Math.max(
                0.1,
                Math.min(slideWidth - labelW - 0.1, unclampedLabelX),
              );
              const labelY = midY - 0.14
                + Math.sign(pptLabelOffsets[linkIndex] ?? 0) * 0.03;

              slide.addShape("roundRect", {
                x: labelX,
                y: labelY,
                w: labelW,
                h: 0.28,
                fill: { color: "6366F1" },
                rectRadius: 0.1,
              });
              slide.addText(pptLabelText, {
                x: labelX,
                y: labelY,
                w: labelW,
                h: 0.28,
                fontSize: 9,
                bold: true,
                align: "center",
                valign: "middle",
                color: "FFFFFF",
              });
            }
          }
        }
      });

      await saveOrgChartPresentation(presentation);
      toast.success(language === "de" ? "PowerPoint exportiert!" : "PowerPoint exported!");
    } catch {
      console.error("Presentation export failed");
      toast.error(language === "de" ? "Fehler beim PowerPoint-Export" : "Error exporting PowerPoint");
    }
  });

  // Zoom & pan state
  const [zoom, setZoom] = useState(1);
  const [autoFitDone, setAutoFitDone] = useState(false);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const isPanning = useRef(false);
  const panStart = useRef({ x: 0, y: 0 });
  const panOrigin = useRef({ x: 0, y: 0 });
  const viewportRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);

  // Auto-fit: scale chart to fit the viewport container
  const fitToView = useCallback(() => {
    if (!viewportRef.current || !innerRef.current) return;
    const vw = viewportRef.current.clientWidth;
    const vh = viewportRef.current.clientHeight;
    const cw = innerRef.current.scrollWidth;
    const ch = innerRef.current.scrollHeight;
    if (cw === 0 || ch === 0) return;
    const scale = Math.min(vw / cw, vh / ch, 1);
    setZoom(scale);
    // Center the chart
    setPan({
      x: (vw - cw * scale) / 2,
      y: (vh - ch * scale) / 2,
    });
  }, []);

  // Auto-fit on first render / data change
  useEffect(() => {
    setAutoFitDone(false);
  }, [currentLevels, safeIndex]);

  useEffect(() => {
    if (autoFitDone) return;
    const timer = setTimeout(() => {
      fitToView();
      setAutoFitDone(true);
    }, 800);
    return () => clearTimeout(timer);
  }, [autoFitDone, fitToView]);

  const zoomAroundPoint = useCallback((factor: number, cx: number, cy: number) => {
    setZoom((prevZoom) => {
      const newZoom = Math.min(Math.max(prevZoom * factor, 0.1), 3);
      const ratio = newZoom / prevZoom;
      setPan((prevPan) => ({
        x: cx - ratio * (cx - prevPan.x),
        y: cy - ratio * (cy - prevPan.y),
      }));
      return newZoom;
    });
  }, []);

  const zoomAroundCenter = useCallback((factor: number) => {
    if (!viewportRef.current) return;
    const rect = viewportRef.current.getBoundingClientRect();
    zoomAroundPoint(factor, rect.width / 2, rect.height / 2);
  }, [zoomAroundPoint]);

  const handleWheel = useCallback((e: React.WheelEvent) => {
    // Only zoom when Ctrl/Cmd is held – otherwise let the page scroll normally
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const factor = e.deltaY > 0 ? 0.9 : 1.1;
    if (!viewportRef.current) return;
    const rect = viewportRef.current.getBoundingClientRect();
    const cx = e.clientX - rect.left;
    const cy = e.clientY - rect.top;
    zoomAroundPoint(factor, cx, cy);
  }, [zoomAroundPoint]);

  const handlePointerDown = useCallback((e: React.PointerEvent) => {
    // Don't intercept clicks on buttons/cards
    if ((e.target as HTMLElement).closest('button, [role="button"]')) return;
    isPanning.current = true;
    panStart.current = { x: e.clientX, y: e.clientY };
    panOrigin.current = { ...pan };
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
  }, [pan]);

  const handlePointerMove = useCallback((e: React.PointerEvent) => {
    if (!isPanning.current) return;
    setPan({
      x: panOrigin.current.x + (e.clientX - panStart.current.x),
      y: panOrigin.current.y + (e.clientY - panStart.current.y),
    });
  }, []);

  const handlePointerUp = useCallback(() => {
    isPanning.current = false;
  }, []);

  // Get entity positions for drawing arrows — use layout-space offsets (not screen-space getBoundingClientRect)
  // so positions are stable regardless of zoom/pan transforms
  const [entityPositions, setEntityPositions] = useState<Map<string, { x: number; y: number; width: number; height: number }>>(new Map());
  const entityRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  // A target change can produce a graph with exactly the same number of nodes
  // and components. Reset against the data identity itself so no interaction,
  // layout or export state leaks from the previously selected target.
  useEffect(() => {
    const nextExpandedNodes = new Set<string>();
    data?.entities.forEach((entity) => {
      if (isRecord(entity) && typeof entity.id === "string") {
        nextExpandedNodes.add(entity.id);
      }
    });

    setExpandedNodes(nextExpandedNodes);
    setAllExpanded(true);
    setChartStyle({ ...DEFAULT_ORG_CHART_STYLE });
    setSafeModeActive(false);
    setCurrentGraphIndex(0);
    setZoom(1);
    setAutoFitDone(false);
    setPan({ x: 0, y: 0 });
    setEntityPositions(new Map());

    isPanning.current = false;
    panStart.current = { x: 0, y: 0 };
    panOrigin.current = { x: 0, y: 0 };
    entityRefs.current.clear();
  }, [data]);

  // Walk up offsetParent chain to accumulate position relative to a container
  const getOffsetRelativeTo = useCallback((el: HTMLElement, container: HTMLElement) => {
    let x = 0;
    let y = 0;
    let current: HTMLElement | null = el;
    while (current && current !== container) {
      x += current.offsetLeft;
      y += current.offsetTop;
      current = current.offsetParent as HTMLElement | null;
    }
    return { x, y };
  }, []);

  useEffect(() => {
    const updatePositions = () => {
      if (!chartRef.current) return;
      const container = chartRef.current;
      const newPositions = new Map<string, { x: number; y: number; width: number; height: number }>();
      
      entityRefs.current.forEach((el, id) => {
        if (el) {
          const offset = getOffsetRelativeTo(el, container);
          const w = el.offsetWidth;
          const h = el.offsetHeight;
          newPositions.set(id, {
            x: offset.x + w / 2,
            y: offset.y + h / 2,
            width: w,
            height: h,
          });
        }
      });
      
      setEntityPositions(newPositions);
    };

    // Update positions after render with multiple passes for stability
    const timeout = setTimeout(updatePositions, 100);
    const timeout2 = setTimeout(updatePositions, 350);
    window.addEventListener("resize", updatePositions);

    // Use ResizeObserver for robust repositioning when cards change size
    let resizeObserver: ResizeObserver | undefined;
    if (chartRef.current) {
      resizeObserver = new ResizeObserver(() => {
        updatePositions();
      });
      resizeObserver.observe(chartRef.current);
    }
    
    return () => {
      clearTimeout(timeout);
      clearTimeout(timeout2);
      window.removeEventListener("resize", updatePositions);
      resizeObserver?.disconnect();
    };
  }, [currentLevels, expandedNodes, chartStyle, safeIndex, getOffsetRelativeTo]);

  const ubos = useMemo(() => {
    return Array.from(uboIds)
      .map((id) => entityMap.get(id))
      .filter(Boolean) as Entity[];
  }, [uboIds, entityMap]);

  // Check if backend actually confirmed UBOs
  const hasConfirmedUbos = useMemo(() => {
    const uboAnalysis = data?.ubo_analysis;
    if (!uboAnalysis) return false;
    if (uboAnalysis.ubo_resolution_status === "historical_only" ||
        uboAnalysis.ubo_resolution_status === "fallback_candidate" ||
        uboAnalysis.ubo_resolution_status === "unresolved" ||
        uboAnalysis.ubo_resolution_status === "not_applicable") return false;
    const uboList = uboAnalysis.ubo_list || [];
    const ownershipUbos = uboAnalysis.ownership_ubos || [];
    const controlUbos = uboAnalysis.control_ubos || [];
    const foundationUbos = uboAnalysis.foundation_ubos || [];
    const fallbackUbos = uboAnalysis.fallback_ubos || [];
    return uboList.length > 0 || ownershipUbos.length > 0 || controlUbos.length > 0 || foundationUbos.length > 0 || fallbackUbos.length > 0;
  }, [data]);

  if (!data) {
    return (
      <div className="rounded-xl border border-border bg-card p-8 text-center">
        <div className="flex flex-col items-center gap-3 text-muted-foreground">
          <div className="w-12 h-12 rounded-xl bg-muted flex items-center justify-center">
            <Building2 className="w-6 h-6" />
          </div>
          <p className="text-sm">{t.orgChart.placeholder}</p>
        </div>
      </div>
    );
  }

  if (currentLevels.length === 0) {
    return (
      <div className="rounded-xl border border-border bg-card p-8 text-center">
        <div className="flex flex-col items-center gap-3 text-muted-foreground">
          <div className="w-12 h-12 rounded-xl bg-muted flex items-center justify-center">
            <Building2 className="w-6 h-6" />
          </div>
          <p className="text-sm">{t.orgChart.noStructure || "Keine Eigentümerstruktur gefunden"}</p>
          <p className="text-xs">
            {data.entities.length} {t.orgChart.entities}, {ownershipConnectionCount} {t.orgChart.connections}
          </p>
        </div>
      </div>
    );
  }

  const renderEntityCard = (entity: Entity) => {
    const entityType = String(entity.type || "").toLowerCase();
    const isPerson = entityType === "person" || entityType === "natural_person" || entityType === "individual";
    const isFoundation = entity.name.toLowerCase().includes("stiftung") || entityType === "foundation";
    // Only show UBO badge if backend confirmed UBOs
    const isUBO = hasConfirmedUbos && uboIds.has(entity.id);

    const info = getEntityInfo(entity);
    const de = language === "de";

    // Backend-driven role aggregation. Pure ownership edges are visualized as graph arrows
    // and excluded here to avoid duplication.
    const isPureOwnershipEdge = (rt: string) =>
      rt === "owns" || rt === "ownership" || rt === "shareholding" ||
      rt === "shareholder_of" || rt === "owns_share_capital";

    const incomingByType = new Map<string, string[]>();

    (data?.relationships || []).forEach((r) => {
      if (!isRecord(r)) return;
      const rt = typeof r.type === "string" ? r.type.toLowerCase() : "";
      if (!rt || rt === "registered_at" || rt === "mentioned_in") return;
      const fromId = typeof r.from_entity_id === "string"
        ? r.from_entity_id
        : typeof r.from === "string" ? r.from : "";
      const toId = typeof r.to_entity_id === "string"
        ? r.to_entity_id
        : typeof r.to === "string" ? r.to : "";

      if ((toId === entity.id || toId === entity.name) && !isPureOwnershipEdge(rt)) {
        const person = entityMap.get(fromId);
        const name = person?.name || (typeof r.from === "string" ? r.from : "");
        if (!incomingByType.has(rt)) incomingByType.set(rt, []);
        incomingByType.get(rt)!.push(name);
      }
    });

    const owners = currentLinks.filter((l) => l.toId === entity.id);
    const owned = currentLinks.filter((l) => l.fromId === entity.id);
    const hasRelationships = owners.length > 0 || owned.length > 0;



    return (
      <div
        key={entity.id}
        ref={(el) => {
          if (el) entityRefs.current.set(entity.id, el);
        }}
        className={cn(
          "relative border-2 p-4 transition-all duration-200 cursor-pointer hover:shadow-card-hover",
          "w-auto min-w-[220px]",
          isUBO && "ring-2 ring-offset-2 ring-offset-background"
        )}
        style={{
          borderRadius: `${chartStyle.borderRadius}px`,
          fontFamily: chartStyle.fontFamily,
          fontSize: `${chartStyle.fontSize}px`,
          backgroundColor: isPerson ? chartStyle.personBg : isFoundation ? chartStyle.foundationBg : chartStyle.cardBg,
          borderColor: isUBO ? chartStyle.primaryColor : chartStyle.borderColor,
          ...(isUBO ? { '--tw-ring-color': chartStyle.primaryColor } as React.CSSProperties : {}),
        }}
        onClick={() => hasRelationships && toggleNode(entity.id)}
      >
        <div className="flex items-start gap-3">
          <div
            className={cn(
              "rounded-lg flex items-center justify-center shrink-0 w-10 h-10",
              isPerson
                ? "bg-secondary-foreground/10"
                : isFoundation
                ? "bg-primary/20"
                : "bg-muted"
            )}
          >
            {isPerson ? (
              <User className="w-5 h-5 text-secondary-foreground" />
            ) : isFoundation ? (
              <Landmark className="w-5 h-5 text-primary" />
            ) : (
              <Building2 className="w-5 h-5 text-muted-foreground" />
            )}
          </div>

          <div className="flex-1 min-w-0">
            <div className="flex items-center flex-wrap gap-1.5 mb-1.5">
              <h4 className="font-semibold text-foreground leading-tight" style={{ fontSize: '1em' }}>
                {info.name || entity.name}
              </h4>
              {isUBO && (
                <span
                  className="shrink-0 font-bold uppercase px-1.5 py-0.5 rounded text-white"
                  style={{ backgroundColor: chartStyle.primaryColor, fontSize: '0.7em' }}
                >
                  UBO
                </span>
              )}


            </div>

            <div className="space-y-1 text-muted-foreground" style={{ fontSize: '0.85em' }}>
              {!isPerson && info.seat && (
                <p><span className="text-foreground/60">{de ? "Sitz" : "Registered seat"}:</span> {info.seat}</p>
              )}
              {!isPerson && info.jurisdiction && (
                <p><span className="text-foreground/60">{de ? "Rechtsordnung" : "Jurisdiction"}:</span> {localizeCountry(info.jurisdiction, de ? "de" : "en")}</p>
              )}
              {!isPerson && info.registrationNumber && (
                <p><span className="text-foreground/60">{de ? "Reg.-Nr." : "Reg. No."}:</span> {info.registrationNumber}</p>
              )}
              {info.address && (
                <p>
                  <span className="text-foreground/60">{de ? "Adresse" : "Address"}:</span> {info.address}
                  {isSuspectAddress(info.address) && (
                    <span
                      data-testid="suspect-address"
                      className="ml-1 inline-block rounded bg-warning-muted px-1 text-warning-foreground"
                      title={de ? "Adresse wirkt unvollständig – bitte mit dem Originaldokument abgleichen" : "Address looks incomplete – please check against the source document"}
                    >
                      {de ? "mit Quelle prüfen" : "check against source"}
                    </span>
                  )}
                </p>
              )}

              {/* Person: roles in other entities — REMOVED per request */}

              {/* Company: people fulfilling roles, grouped by type */}
              {!isPerson && incomingByType.size > 0 && (
                <div className="pt-1.5 mt-1.5 border-t border-border/50 space-y-1">
                  {Array.from(incomingByType.entries()).map(([roleType, names]) => {
                    const label = formatOrgChartRelationshipLabel(roleType, language) || roleType;
                    return (
                      <div key={roleType}>
                        <p className="font-medium text-foreground/70">{label}:</p>
                        <ul className="list-none">
                          {names.map((n, idx) => (
                            <li key={idx} className="truncate">• {n}</li>
                          ))}
                        </ul>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {hasRelationships && (
            <div className="shrink-0 rounded-full bg-muted flex items-center justify-center w-6 h-6">
              {expandedNodes.has(entity.id) ? (
                <ChevronUp className="w-4 h-4 text-muted-foreground" />
              ) : (
                <ChevronDown className="w-4 h-4 text-muted-foreground" />
              )}
            </div>
          )}
        </div>
      </div>
    );
  };

  // Render SVG arrows between levels
  const renderArrows = () => {
    const arrows: JSX.Element[] = [];
    if (entityPositions.size === 0 || currentLinks.length === 0) return arrows;

    // Use layout dimensions (unaffected by transforms) for label clamping
    const chartWidth = chartRef.current?.scrollWidth ?? 0;
    const chartHeight = chartRef.current?.scrollHeight ?? 0;
    const LABEL_W = 64;
    const LABEL_H = 28;
    const LABEL_MARGIN = 10;
    const LABEL_PADDING = 18;
    const placedLabels: Array<{ left: number; top: number; right: number; bottom: number }> = [];
    const nodeBoxes = Array.from(entityPositions.values()).map((pos) => ({
      left: pos.x - pos.width / 2,
      right: pos.x + pos.width / 2,
      top: pos.y - pos.height / 2,
      bottom: pos.y + pos.height / 2,
    }));

    const overlapsRect = (
      a: { left: number; right: number; top: number; bottom: number },
      b: { left: number; right: number; top: number; bottom: number },
      padding = 0,
    ) =>
      !(a.right + padding <= b.left || a.left - padding >= b.right || a.bottom + padding <= b.top || a.top - padding >= b.bottom);

    const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

    const edgeLabels = currentLinks.map((link) => {
      const baseLabel = formatOrgChartEdgeLabel(
        link.relationType,
        link.percentage,
        language,
      );
      const edgeIsUncertain = uncertaintyActive || link.uncertain === true;
      if (link.historical) {
        return `${baseLabel ? `${baseLabel} · ` : ""}${language === "de" ? "historisch" : "historical"}`;
      }
      return edgeIsUncertain
        ? (baseLabel
          ? `${baseLabel} · ${language === "de" ? "unsicher" : "uncertain"}`
          : (language === "de" ? "unsicher" : "uncertain"))
        : baseLabel;
    });
    const edgeLabelWidths = edgeLabels.map((label) =>
      label ? Math.max(LABEL_W, label.length * 7 + 16) : 0
    );
    const edgeLabelOffsets = assignParallelOrgChartLabelOffsets(
      currentLinks,
      edgeLabelWidths,
      LABEL_PADDING,
    );

    const getLabelPosition = (
      startX: number,
      startY: number,
      endX: number,
      endY: number,
      labelWidth: number,
      preferredXOffset: number,
    ) => {
      const midY = (startY + endY) / 2;
      // Compute actual bezier midpoint (t=0.5): for cubic M sx sy C sx midY, ex midY, ex ey
      const bezMidX = (startX + endX) / 2;
      const bezMidY = startY * 0.125 + midY * 0.375 + midY * 0.375 + endY * 0.125;

      const preferredX = bezMidX + preferredXOffset;
      const candidates = [
        { x: preferredX, y: bezMidY },
        { x: preferredX, y: bezMidY - LABEL_H - LABEL_MARGIN },
        { x: preferredX, y: bezMidY + LABEL_H + LABEL_MARGIN },
      ].map((c) => ({
        x: clamp(c.x, labelWidth / 2 + 4, Math.max(labelWidth / 2 + 4, chartWidth - labelWidth / 2 - 4)),
        y: clamp(c.y, LABEL_H / 2 + 4, Math.max(LABEL_H / 2 + 4, chartHeight - LABEL_H / 2 - 4)),
      }));

      let best = { x: candidates[0].x, y: candidates[0].y, rect: { left: 0, right: 0, top: 0, bottom: 0 }, penalty: Infinity };
      candidates.forEach((c) => {
        const rect = {
          left: c.x - labelWidth / 2,
          right: c.x + labelWidth / 2,
          top: c.y - LABEL_H / 2,
          bottom: c.y + LABEL_H / 2,
        };
        let penalty = Math.hypot(c.x - preferredX, c.y - bezMidY) * 2;
        nodeBoxes.forEach((box) => { if (overlapsRect(rect, box, 6)) penalty += 500; });
        placedLabels.forEach((box) => { if (overlapsRect(rect, box, 4)) penalty += 400; });
        if (penalty < best.penalty) best = { x: c.x, y: c.y, rect, penalty };
      });

      placedLabels.push(best.rect);
      return { x: best.x, y: best.y, midY };
    };

    currentLinks.forEach((link, index) => {
      const fromPos = entityPositions.get(link.fromId);
      const toPos = entityPositions.get(link.toId);
      if (!fromPos || !toPos) return;

      const startX = fromPos.x;
      const startY = fromPos.y + fromPos.height / 2 + 2;
      const endX = toPos.x;
      const endY = toPos.y - toPos.height / 2 - 2;
      const labelText = edgeLabels[index];
      const textWidth = edgeLabelWidths[index] || LABEL_W;
      const { x: labelX, y: labelY, midY } = getLabelPosition(
        startX,
        startY,
        endX,
        endY,
        textWidth,
        edgeLabelOffsets[index] ?? 0,
      );

      const edgeIsUncertain = uncertaintyActive || link.uncertain === true;
      const edgeStroke = edgeIsUncertain || link.historical ? "hsl(var(--warning))" : chartStyle.primaryColor;
      const edgeOpacity = edgeIsUncertain || link.historical ? "0.55" : "0.7";
      const edgeDash = edgeIsUncertain || link.historical ? "6 4" : undefined;

      arrows.push(
        <g
          key={`arrow-${index}`}
          data-uncertain={edgeIsUncertain || undefined}
          data-historical={link.historical || undefined}
        >
          <path
            d={`M ${startX} ${startY} C ${startX} ${midY}, ${endX} ${midY}, ${endX} ${endY}`}
            fill="none"
            stroke={edgeStroke}
            strokeWidth={chartStyle.arrowWidth}
            strokeOpacity={edgeOpacity}
            strokeDasharray={edgeDash}
            markerEnd="url(#arrowhead)"
          />
          {labelText && (
              <g>
                <rect
                  x={labelX - textWidth / 2}
                  y={labelY - LABEL_H / 2}
                  width={textWidth}
                  height={LABEL_H}
                  rx="6"
                  fill="hsl(var(--background))"
                  stroke={edgeIsUncertain || link.historical ? "hsl(var(--warning))" : "hsl(var(--border))"}
                  strokeWidth="1"
                />
                <text
                  x={labelX}
                  y={labelY + 4}
                  textAnchor="middle"
                  fontSize="11"
                  fontWeight="600"
                  fill={edgeIsUncertain || link.historical ? "hsl(var(--warning))" : chartStyle.primaryColor}
                >
                  {labelText}
                </text>
              </g>
          )}
        </g>
      );
    });

    return arrows;
  };

  // P0 Hard guard: if backend signals uncertainty and the user has NOT opted
  // into safe-mode, replace the entire chart with the warning view.
  if (blockClean && !renderSafeMode) {
    return (
      <UncertaintyWarning
        assessment={uncertainty}
        language={language}
        safeModeActive={safeModeActive}
        onToggleSafeMode={() => setSafeModeActive((v) => !v)}
      />
    );
  }

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Persistent uncertainty banner in safe-mode */}
      {renderSafeMode && (
        <UncertaintyWarning
          assessment={uncertainty}
          language={language}
          safeModeActive={safeModeActive}
          onToggleSafeMode={() => setSafeModeActive((v) => !v)}
        />
      )}
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
            <Building2 className="w-5 h-5 text-primary" />
          </div>
          <div>
            <h3 className="font-semibold text-foreground">{t.orgChart.title}</h3>
            <p className="text-xs text-muted-foreground">
              {currentGraph.entityIds.size || entityMap.size} {t.orgChart.entities} • {currentLinks.length} {t.orgChart.connections}
              {graphs.length > 1 && ` • ${language === "de" ? "Struktur" : "Structure"} ${safeIndex + 1}/${graphs.length}`}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {/* Style Customizer */}
          <OrgChartStyleCustomizer style={chartStyle} onChange={setChartStyle} language={language} />

          <Button
            variant="outline"
            size="sm"
            onClick={toggleExpandAll}
            className="h-8"
          >
            <Maximize2 className="w-4 h-4 mr-1" />
            {allExpanded ? (t.orgChart.collapseAll || "Einklappen") : (t.orgChart.expandAll || "Aufklappen")}
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={handleDownload}
            className="h-8"
            title={downloadsLocked ? (language === "de" ? "Anmeldung erforderlich" : "Sign-in required") : undefined}
          >
            {downloadsLocked ? <Lock className="w-4 h-4 mr-1" /> : <Download className="w-4 h-4 mr-1" />}
            PNG
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={handleExportPDF}
            className="h-8"
            title={downloadsLocked ? (language === "de" ? "Anmeldung erforderlich" : "Sign-in required") : undefined}
          >
            {downloadsLocked ? <Lock className="w-4 h-4 mr-1" /> : <FileText className="w-4 h-4 mr-1" />}
            PDF
          </Button>

          <Button
            variant="default"
            size="sm"
            onClick={handleExportPPT}
            className="h-8"
            title={downloadsLocked ? (language === "de" ? "Anmeldung erforderlich" : "Sign-in required") : undefined}
          >
            {downloadsLocked ? <Lock className="w-4 h-4 mr-1" /> : <Presentation className="w-4 h-4 mr-1" />}
            PowerPoint
          </Button>
        </div>
      </div>

      {/* Legend */}
      <div className="flex items-center gap-4 text-xs text-muted-foreground flex-wrap">
        <div className="flex items-center gap-1.5">
          <div className="w-3 h-3 rounded bg-primary/20 border border-primary/30" />
          <span>{t.orgChart.foundation}</span>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="w-3 h-3 rounded bg-card border-2 border-border" />
          <span>{t.orgChart.company}</span>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="w-3 h-3 rounded bg-secondary border border-secondary-foreground/20" />
          <span>{t.orgChart.person}</span>
        </div>
        {hasConfirmedUbos && (
          <div className="flex items-center gap-1.5">
            <div className="w-3 h-3 rounded ring-2 ring-primary ring-offset-1" />
            <span>UBO</span>
          </div>
        )}
        {(data.historicalSourceDocumentIds?.length ?? 0) > 0 && (
          <div className="flex items-center gap-1.5">
            <div className="h-0 w-4 border-t border-dashed border-amber-500" />
            <span>{language === "de" ? "Historische Beziehung" : "Historical relationship"}</span>
          </div>
        )}
      </div>

      {/* UBO Section */}
      {hasConfirmedUbos && ubos.length > 0 && (
        <div className="rounded-xl border border-primary/30 bg-primary/5 p-4">
          <div className="flex items-center gap-2 mb-3">
            <Users className="w-4 h-4 text-primary" />
            <h4 className="font-semibold text-sm text-foreground">
              {t.orgChart.uboTitle}
            </h4>
          </div>
          <div className="flex flex-wrap gap-2">
            {ubos.map((ubo) => (
              <div
                key={ubo.id}
                className="flex items-center gap-2 px-3 py-2 rounded-lg bg-background border border-border"
              >
                <User className="w-4 h-4 text-primary" />
                <span className="text-sm font-medium text-foreground">
                  {ubo.name}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Pagination for multiple structures */}
      {graphs.length > 1 && (
        <div className="flex items-center justify-center gap-3">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setCurrentGraphIndex((i) => Math.max(0, i - 1))}
            disabled={safeIndex === 0}
            className="h-8"
          >
            <ChevronLeft className="w-4 h-4" />
          </Button>

          <div className="flex items-center gap-2 flex-wrap justify-center">
            {graphs.map((g, i) => (
              <button
                key={i}
                onClick={() => setCurrentGraphIndex(i)}
                className={cn(
                  "px-3 py-1.5 rounded-lg text-xs font-medium transition-colors border truncate max-w-[180px]",
                  i === safeIndex
                    ? "bg-primary text-primary-foreground border-primary"
                    : "bg-card text-muted-foreground border-border hover:bg-muted"
                )}
                title={getGraphLabel(g, i)}
              >
                {getGraphLabel(g, i)}
              </button>
            ))}
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={() => setCurrentGraphIndex((i) => Math.min(graphs.length - 1, i + 1))}
            disabled={safeIndex === graphs.length - 1}
            className="h-8"
          >
            <ChevronRight className="w-4 h-4" />
          </Button>
        </div>
      )}

      {/* Zoom Controls */}
      <div className="flex items-center gap-2 justify-end">
        <Button variant="outline" size="sm" className="h-8 w-8 p-0" onClick={() => zoomAroundCenter(1.2)}>
          <ZoomIn className="w-4 h-4" />
        </Button>
        <span className="text-xs text-muted-foreground w-12 text-center">{Math.round(zoom * 100)}%</span>
        <Button variant="outline" size="sm" className="h-8 w-8 p-0" onClick={() => zoomAroundCenter(0.8)}>
          <ZoomOut className="w-4 h-4" />
        </Button>
        <Button variant="outline" size="sm" className="h-8" onClick={fitToView}>
          <Locate className="w-4 h-4 mr-1" />
          {language === "de" ? "Einpassen" : "Fit"}
        </Button>
      </div>

      {/* DAG Chart with zoom/pan */}
      <div
        ref={viewportRef}
        className={cn("rounded-xl border bg-card overflow-hidden relative cursor-grab active:cursor-grabbing", severity === "danger" ? "border-dashed border-destructive/30 opacity-80" : "border-border")}
        style={{ height: "70vh", minHeight: "400px", touchAction: "none" }}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <div
          ref={(el) => {
            innerRef.current = el;
            (chartRef as React.MutableRefObject<HTMLDivElement | null>).current = el;
          }}
          className="relative"
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: "0 0",
            width: "max-content",
            minWidth: "100%",
            fontFamily: chartStyle.fontFamily,
            fontSize: `${chartStyle.fontSize}px`,
          }}
        >
          {/* SVG for arrows */}
          <svg
            className="absolute inset-0 w-full h-full pointer-events-none"
            style={{ zIndex: 1 }}
          >
            <defs>
              <marker
                id="arrowhead"
                markerWidth="10"
                markerHeight="7"
                refX="9"
                refY="3.5"
                orient="auto"
              >
                <polygon
                  points="0 0, 10 3.5, 0 7"
                  fill={chartStyle.primaryColor}
                  fillOpacity="0.7"
                />
              </marker>
            </defs>
            {renderArrows()}
          </svg>

          {/* Entity levels */}
          <div
            className="relative z-10 flex flex-col items-center py-8 p-6"
            style={{
              gap: currentGraph.entityIds.size <= 4 ? "100px" : currentGraph.entityIds.size <= 8 ? "140px" : "120px"
            }}
          >
            {currentLevels.map((level, levelIndex) => {
              const entitiesInLevel = level.entityIds.length;
              const maxPerRow = currentGraph.entityIds.size > 8 ? 4 : 3;

              return (
                <div key={levelIndex} className="flex flex-col items-center w-full">
                  {level.label && (
                    <div className="mb-3 px-4 py-1.5 rounded-full bg-muted/60 border border-border">
                      <span className="font-semibold text-muted-foreground uppercase tracking-wider" style={{ fontSize: '0.75em' }}>
                        {level.label}
                      </span>
                    </div>
                  )}

                  <div
                    className={cn(
                      "flex justify-center",
                      entitiesInLevel <= 4 ? "flex-nowrap" : "flex-wrap",
                      currentGraph.entityIds.size > 8 ? "gap-3" : "gap-4"
                    )}
                    style={{
                      maxWidth: entitiesInLevel > maxPerRow ? `${maxPerRow * 320}px` : undefined,
                      minWidth: entitiesInLevel <= 4 ? `${entitiesInLevel * 280}px` : undefined
                    }}
                  >
                    {level.entityIds.map((entityId) => {
                      const entity = entityMap.get(entityId);
                      if (!entity) return null;
                      return renderEntityCard(entity);
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
