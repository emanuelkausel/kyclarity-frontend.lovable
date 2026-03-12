import { useMemo, useState, useRef, useEffect } from "react";
import { Building2, User, ChevronDown, ChevronUp, Users, Landmark, Download, Maximize2, Filter, FileText, Presentation } from "lucide-react";
import { cn } from "@/lib/utils";
import { useLanguage } from "@/contexts/LanguageContext";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { toPng } from "html-to-image";
import { toast } from "sonner";
import jsPDF from "jspdf";
import pptxgen from "pptxgenjs";
import { OrgChartStyleCustomizer, DEFAULT_ORG_CHART_STYLE, type OrgChartStyle } from "@/components/OrgChartStyleCustomizer";
// Types imported from lib/types.ts but OrgChart uses flexible internal types for compatibility

// Info categories that can be filtered
type InfoCategory = 
  | "birthDate" 
  | "nationality" 
  | "roles" 
  | "legalForm" 
  | "seat" 
  | "registration" 
  | "shareCapital" 
  | "foundingDate" 
  | "address" 
  | "status"
  | "purpose"
  | "financialYearEnd"
  | "identifiers";

const INFO_CATEGORY_LABELS: Record<InfoCategory, { de: string; en: string }> = {
  birthDate: { de: "Geburtsdatum", en: "Birth Date" },
  nationality: { de: "Nationalität", en: "Nationality" },
  roles: { de: "Rollen/Funktionen", en: "Roles" },
  legalForm: { de: "Rechtsform", en: "Legal Form" },
  seat: { de: "Sitz", en: "Seat" },
  registration: { de: "Registrierung", en: "Registration" },
  shareCapital: { de: "Stammkapital", en: "Share Capital" },
  foundingDate: { de: "Gründungsdatum", en: "Founding Date" },
  address: { de: "Adresse", en: "Address" },
  status: { de: "Status", en: "Status" },
  purpose: { de: "Unternehmensgegenstand", en: "Business Purpose" },
  financialYearEnd: { de: "Geschäftsjahresende", en: "Financial Year End" },
  identifiers: { de: "Kennungen (EUID, etc.)", en: "Identifiers (EUID, etc.)" },
};

const ALL_INFO_CATEGORIES: InfoCategory[] = Object.keys(INFO_CATEGORY_LABELS) as InfoCategory[];

// Internal entity type: backend entity + flexible access
interface Entity {
  id: string;
  type: string;
  name: string;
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

// Parse birth date embedded in entity name (e.g. "Martin Sponring, geb. 14.08.1965")
const parseNameAndBirthDate = (name: string): { cleanName: string; birthDate?: string } => {
  // Match patterns like ", geb. 14.08.1965" or ", geboren am 14.08.1965" or ", *14.08.1965"
  const birthMatch = name.match(/,?\s*(?:geb\.?|geboren\s+(?:am\s+)?|\*)\s*(\d{1,2}[./]\d{1,2}[./]\d{2,4})/i);
  if (birthMatch) {
    const cleanName = name.replace(birthMatch[0], "").trim();
    return { cleanName, birthDate: birthMatch[1] };
  }
  return { cleanName: name };
};

// Helper to extract entity info from various JSON formats
const getEntityInfo = (entity: Entity) => {
  // Parse birth date from name if embedded
  const { cleanName, birthDate: nameEmbeddedBirthDate } = parseNameAndBirthDate(entity.name || "");

  // Check if data is nested in "attributes" object
  const attrs = (entity.attributes && typeof entity.attributes === "object") 
    ? entity.attributes as Record<string, unknown>
    : {};
  
  // Merge top-level and attributes for searching
  const searchObj = { ...entity, ...attrs };

  const get = (keys: string[]): string | undefined => {
    for (const key of keys) {
      // Check in merged object
      const val = searchObj[key];
      if (val !== undefined && val !== null && val !== "") {
        return String(val);
      }
    }
    return undefined;
  };

  const getArray = (keys: string[]): string[] | undefined => {
    for (const key of keys) {
      const val = searchObj[key];
      if (Array.isArray(val) && val.length > 0) {
        return val.map(String);
      }
    }
    return undefined;
  };

  // Try to extract nested address object
  const extractAddress = (): string | undefined => {
    // First check for direct string fields
    const directAddress = get(["business_address", "businessAddress", "geschaeftsadresse", "geschäftsadresse"]);
    if (directAddress) return directAddress;
    
    const addr = searchObj.address || searchObj.adresse || (searchObj.addresses as unknown[])?.[0];
    if (typeof addr === "string") return addr;
    if (addr && typeof addr === "object") {
      const a = addr as Record<string, unknown>;
      const parts = [
        a.street || a.strasse || a.streetAddress,
        a.houseNumber || a.house_number || a.housenumber,
        a.postalCode || a.postal_code || a.zip || a.plz,
        a.city || a.stadt || a.locality,
        a.country || a.land
      ].filter(Boolean);
      return parts.length > 0 ? parts.join(" ") : undefined;
    }
    return undefined;
  };

  // Try to extract nested registration info
  const extractRegistration = (): string | undefined => {
    // First check for direct registration number fields
    const directReg = get(["company_register_number", "companyRegisterNumber", "firmenbuchnummer", "fn_number", "registration_number", "registrationNumber"]);
    if (directReg) return directReg;
    
    const reg = searchObj.registration || searchObj.registerInfo || searchObj.register_info;
    if (typeof reg === "string") return reg;
    if (reg && typeof reg === "object") {
      const r = reg as Record<string, unknown>;
      const court = r.court || r.registergericht || r.registerCourt;
      const number = r.number || r.registernummer || r.registerNumber || r.hrb || r.fn;
      if (court && number) return `${court} ${number}`;
      if (number) return String(number);
    }
    return get(["registernummer", "registerNumber", "register_number", "firmenbuchnummer", "handelsregister", "hrb", "fn", "registerNummer"]);
  };

  // Extract identifiers like EUID, OENB number, etc.
  const extractIdentifiers = (): Record<string, string> | undefined => {
    const ids: Record<string, string> = {};
    
    // Check for specific identifier fields
    const euid = get(["euid", "EUID", "lei"]);
    if (euid) ids["EUID"] = euid;
    
    const oenbId = get(["oenb_identnumber", "oenbIdentnumber", "oenb_id", "oenbId"]);
    if (oenbId) ids["OENB"] = oenbId;
    
    const lei = get(["lei", "LEI", "legalEntityIdentifier"]);
    if (lei && !ids["EUID"]) ids["LEI"] = lei;
    
    const duns = get(["duns", "DUNS", "dunsNumber"]);
    if (duns) ids["DUNS"] = duns;
    
    // Check for nested identifiers object
    const nestedIds = searchObj.identifiers || searchObj.identifier || searchObj.ids;
    if (nestedIds && typeof nestedIds === "object") {
      Object.assign(ids, nestedIds as Record<string, string>);
    }
    
    return Object.keys(ids).length > 0 ? ids : undefined;
  };

  // Collect all non-standard top-level fields for fallback display
  // Exclude fields already extracted by getEntityInfo above AND known backend fields
  const standardKeys = new Set([
    "id", "type", "name", "canonical_name", "attributes", "source_file", "page", "evidence_text", "confidence",
    // Backend entity fields already handled by getEntityInfo
    "address", "jurisdiction", "registration_number", "registrationNumber", "entity_type", "entity_id",
    // Field name variants already searched by getEntityInfo
    "birthDate", "birth_date", "dateOfBirth", "date_of_birth", "geburtsdatum", "dob",
    "nationality", "nationalität", "staatsangehörigkeit", "citizenship",
    "roles", "role", "funktion", "funktionen", "position", "positions",
    "legalForm", "legal_form", "rechtsform", "companyType", "company_type",
    "seat", "sitz", "headquarters", "location", "standort", "registeredOffice", "registered_office",
    "business_address", "businessAddress", "geschaeftsadresse",
    "company_register_number", "companyRegisterNumber", "firmenbuchnummer", "fn_number",
    "shareCapital", "share_capital", "stammkapital", "share_capital_eur", "shareCapitalEur",
    "shareCapitalAmount", "share_capital_amount", "stammkapital_betrag",
    "foundingDate", "founding_date", "gründungsdatum", "gruendungsdatum",
    "status", "state", "companyStatus", "company_status",
    "purpose", "zweck", "businessPurpose", "business_purpose",
    "financial_year_end", "financialYearEnd", "geschaeftsjahresende",
    "euid", "EUID", "lei", "LEI", "oenb_identnumber", "duns", "DUNS",
    "identifiers", "identifier", "ids",
    "registerInfo", "register_info", "registration",
  ]);
  const extraFields: Record<string, string> = {};
  Object.entries(entity).forEach(([key, val]) => {
    if (!standardKeys.has(key) && val !== undefined && val !== null && val !== "") {
      extraFields[key] = String(val);
    }
  });

  return {
    cleanName,
    birthDate: get(["birthDate", "birth_date", "dateOfBirth", "date_of_birth", "geburtsdatum", "dob", "Geburtsdatum", "DateOfBirth"]) || nameEmbeddedBirthDate,
    roles: getArray(["roles", "role", "funktion", "funktionen", "position", "positions", "Rollen", "Funktion"]),
    legalForm: get(["legalForm", "legal_form", "rechtsform", "companyType", "company_type", "Rechtsform", "LegalForm", "form"]),
    seat: get(["seat", "sitz", "headquarters", "location", "standort", "Sitz", "registeredOffice", "registered_office", "jurisdiction"]),
    address: extractAddress(),
    registration: extractRegistration(),
    shareCapital: (() => {
      // Check for share_capital_eur first (common format)
      const shareCapEur = searchObj.share_capital_eur || searchObj.shareCapitalEur;
      if (typeof shareCapEur === "number") {
        return { amount: shareCapEur, currency: "EUR" };
      }
      
      const sc = searchObj.shareCapital || searchObj.share_capital || searchObj.stammkapital || searchObj.Stammkapital;
      if (sc && typeof sc === "object" && "amount" in (sc as object)) {
        const obj = sc as { amount: number; currency?: string };
        return { amount: obj.amount, currency: obj.currency || "EUR" };
      }
      const amount = searchObj.shareCapitalAmount || searchObj.share_capital_amount || searchObj.stammkapital_betrag;
      if (typeof amount === "number") {
        return { amount, currency: "EUR" };
      }
      // Try to parse string amount
      const strAmount = get(["stammkapital", "shareCapital", "share_capital"]);
      if (strAmount) {
        const parsed = parseFloat(strAmount.replace(/[^\d.,]/g, "").replace(",", "."));
        if (!isNaN(parsed)) {
          return { amount: parsed, currency: "EUR" };
        }
      }
      return undefined;
    })(),
    nationality: get(["nationality", "nationalität", "staatsangehörigkeit", "citizenship", "Nationalität", "Staatsangehörigkeit"]),
    identifiers: extractIdentifiers(),
    // Additional fields that might be in the data
    foundingDate: get(["foundingDate", "founding_date", "gründungsdatum", "gruendungsdatum", "established", "Gründungsdatum"]),
    status: get(["status", "Status", "state", "companyStatus", "company_status"]),
    purpose: get(["purpose", "zweck", "businessPurpose", "business_purpose", "Unternehmensgegenstand"]),
    financialYearEnd: get(["financial_year_end", "financialYearEnd", "geschaeftsjahresende", "geschäftsjahresende", "fiscal_year_end"]),
    // Evidence and confidence from backend
    evidenceText: get(["evidence_text", "evidenceText"]),
    confidence: get(["confidence"]),
    // Return extra top-level fields for fallback display
    rawAttributes: attrs,
    extraFields,
  };
};

interface Relationship {
  type: string;
  from: string;
  to: string;
  percentage?: number;
  ownership_percent?: number | null;
  ownership_basis?: string;
  attributes?: {
    ownership_pct?: number;
    [key: string]: unknown;
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
interface OrgChartData {
  entities: any[];
  relationships: any[];
  ubo_analysis?: any;
}

interface OrgChartProps {
  data: OrgChartData | null;
}

interface OwnershipLink {
  fromId: string;
  toId: string;
  percentage?: number;
}

interface Level {
  entityIds: string[];
  label?: string;
}

export const OrgChart = ({ data }: OrgChartProps) => {
  const { t, language } = useLanguage();
  const [expandedNodes, setExpandedNodes] = useState<Set<string>>(new Set());
  const [allExpanded, setAllExpanded] = useState(true);
  const [visibleCategories, setVisibleCategories] = useState<Set<InfoCategory>>(new Set(ALL_INFO_CATEGORIES));
  const chartRef = useRef<HTMLDivElement>(null);
  const [chartStyle, setChartStyle] = useState<OrgChartStyle>({ ...DEFAULT_ORG_CHART_STYLE });
  const toggleCategory = (category: InfoCategory) => {
    setVisibleCategories((prev) => {
      const next = new Set(prev);
      if (next.has(category)) {
        next.delete(category);
      } else {
        next.add(category);
      }
      return next;
    });
  };

  const toggleAllCategories = () => {
    if (visibleCategories.size === ALL_INFO_CATEGORIES.length) {
      setVisibleCategories(new Set());
    } else {
      setVisibleCategories(new Set(ALL_INFO_CATEGORIES));
    }
  };

  const { levels, ownershipLinks, entityMap, uboIds, ownershipConnectionCount } = useMemo(() => {
    if (!data) return { levels: [], ownershipLinks: [], entityMap: new Map(), uboIds: new Set<string>(), ownershipConnectionCount: 0 };

    const entityMap = new Map<string, Entity>();
    data.entities.forEach((e) => entityMap.set(e.id, e));

    // Build name-to-ID lookup for resolving name-based relationship references
    // The backend may send entity names in from/to fields instead of IDs
    const nameToId = new Map<string, string>();
    data.entities.forEach((e) => {
      if (e.name) {
        const nameLower = e.name.toLowerCase().trim();
        nameToId.set(nameLower, e.id);
      }
      // Also index by canonical_name if available
      const canonical = (e as any).canonical_name;
      if (canonical) {
        nameToId.set(canonical.toLowerCase().trim(), e.id);
      }
    });

    // Resolve a from/to value to an entity ID (handles both ID and name references)
    const resolveEntityRef = (ref: string): string => {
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
        t === "owns_share_capital" ||
        t.includes("ownership") ||
        t.includes("owns") ||
        t.includes("shareholder") ||
        t.includes("shareholding")
      );
    };

    const ownershipRels = data.relationships
      .filter((r) => isOwnershipType(r.type))
      .map((r) => {
        const t = (r.type || "").toLowerCase();
        const inferredPct = t.includes("sole_shareholder") ? 100 : undefined;
        // Extract ownership percentage from various possible locations
        const attrs = r.attributes || {};
        const computed = (attrs.computed || {}) as Record<string, unknown>;
        // Try percentage field, then ownership_percent, then nested attrs
        const rawPct = r.percentage ?? r.ownership_percent;
        const ownershipPct = (typeof rawPct === 'number' ? rawPct : null) ?? 
                           (typeof attrs.ownership_pct === 'number' ? attrs.ownership_pct : null) ?? 
                           (typeof computed.ownership_pct === 'number' ? computed.ownership_pct : null) ?? 
                           inferredPct;
        return {
          ...r,
          from: resolveEntityRef(r.from),
          to: resolveEntityRef(r.to),
          percentage: ownershipPct,
        };
      });

    // Debug: log data flow for troubleshooting
    console.log("[OrgChart] Entities:", data.entities.length, "Relationships:", data.relationships.length);
    console.log("[OrgChart] Relationship types:", [...new Set(data.relationships.map(r => r.type))]);
    console.log("[OrgChart] Ownership rels found:", ownershipRels.length, ownershipRels.map(r => ({ from: r.from, to: r.to, pct: r.percentage, type: r.type })));
    console.log("[OrgChart] Name resolution map:", Object.fromEntries(nameToId));

    // Merge ownership chains from ubo_analysis
    const dataWithAnalysis = data as OrgChartData & {
      ubo_analysis?: {
        ubo_list?: { entity_id?: string; ubo_entity_id?: string; person_name?: string; canonical_name?: string }[];
        chains?: {
          chain_type?: string;
          basis?: string;
          ubo_name?: string;
          path?: string[];
          effective_ownership_percent?: number | null;
          links?: {
            from: string;
            to: string;
            relationship_type?: string;
            ownership_percentage?: number;
          }[];
        }[];
      };
    };

    const ownershipRelsFromAnalysis =
      dataWithAnalysis.ubo_analysis?.chains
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

    // Deduplicate ownership rels (main relationships + ubo_analysis chains may overlap)
    const seenOwnershipKeys = new Set<string>();
    const allOwnershipRels = [...ownershipRels, ...ownershipRelsFromAnalysis].filter((rel) => {
      const key = `${rel.from}→${rel.to}`;
      if (seenOwnershipKeys.has(key)) return false;
      seenOwnershipKeys.add(key);
      return true;
    });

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

    // Find UBOs
    const uboRels = data.relationships.filter((r) => r.type === "ubo_of");
    const uboIds = new Set(uboRels.map((r) => resolveEntityRef(r.from)));
    (dataWithAnalysis.ubo_analysis?.ubo_list || []).forEach((ubo) => {
      // Support both old format (entity_id/ubo_entity_id) and new format (person_name/canonical_name)
      const id = (ubo.ubo_entity_id || ubo.entity_id || "").toString();
      if (id) uboIds.add(id);
      
      // New format: match by person_name or canonical_name against entity names
      const personName = ubo.person_name || ubo.canonical_name;
      if (personName) {
        const nameNormalized = personName.toLowerCase().trim();
        entityMap.forEach((entity, entityId) => {
          const entityName = (entity.name || "").toLowerCase().trim();
          const entityCanonical = ((entity as any).canonical_name || "").toLowerCase().trim();
          if (entityName === nameNormalized || entityCanonical === nameNormalized) {
            uboIds.add(entityId);
          }
        });
      }
    });

    // Build ownership links (normalized)
    const ownershipLinks: OwnershipLink[] = allOwnershipRels.map((r) => {
      let pct: number | undefined;
      if (typeof r.percentage === 'number') {
        pct = r.percentage;
      } else if (typeof r.percentage === 'string') {
        const parsed = parseFloat(r.percentage);
        if (!isNaN(parsed)) pct = parsed;
      }
      return { fromId: r.from, toId: r.to, percentage: pct };
    });

    // Debug: log final ownership links
    console.log("[OrgChart] Ownership links:", ownershipLinks.map(l => ({ from: l.fromId, to: l.toId, pct: l.percentage })));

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

    // Build hierarchical levels starting with UBOs at the top
    // UBOs = all natural persons (type: "person") who directly hold shares
    const levels: Level[] = [];
    const assigned = new Set<string>();
    
    // Level 0: UBOs = natural persons who own shares in entities
    const personsWhoOwnShares = Array.from(allEntityIds).filter((id) => {
      const entity = entityMap.get(id);
      if (!entity) return false;
      const entityType = String(entity.type || "").toLowerCase();
      const isPerson = entityType === "person" || entityType === "natural_person" || entityType === "individual";
      const ownsEntities = owns.has(id) && owns.get(id)!.size > 0;
      return isPerson && ownsEntities;
    });
    
    // Also include entities explicitly marked as UBOs
    const explicitUbos = Array.from(uboIds).filter((id) => entityMap.has(id) && !personsWhoOwnShares.includes(id));
    const uboLevel = [...personsWhoOwnShares, ...explicitUbos];
    
    if (uboLevel.length > 0) {
      levels.push({ entityIds: uboLevel, label: "UBOs (Wirtschaftlich Berechtigte)" });
      uboLevel.forEach((id) => assigned.add(id));
    }
    
    // Then find remaining root entities (own others but not owned by anyone, excluding UBOs)
    // These are typically holding companies or other legal entities at the top
    const rootEntities = Array.from(allEntityIds).filter(
      (id) => !assigned.has(id) && (!ownedBy.has(id) || ownedBy.get(id)!.size === 0)
    );
    
    // Add root entities as next level if they exist
    if (rootEntities.length > 0) {
      levels.push({ entityIds: rootEntities, label: "Holdinggesellschaften" });
      rootEntities.forEach((id) => assigned.add(id));
    }

    // Build remaining levels via BFS (owned entities)
    let currentLevelIds = [...uboLevel, ...rootEntities];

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
  }, [data]);

  // Get all node IDs for expand/collapse
  const allNodeIds = useMemo(() => {
    return levels.flatMap((level) => level.entityIds);
  }, [levels]);

  // Auto-expand all nodes on initial load
  useEffect(() => {
    if (allNodeIds.length > 0 && expandedNodes.size === 0) {
      setExpandedNodes(new Set(allNodeIds));
    }
  }, [allNodeIds]);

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

  const handleDownload = async () => {
    if (!chartRef.current) return;

    try {
      const previousExpanded = new Set(expandedNodes);
      setExpandedNodes(new Set(allNodeIds));
      await new Promise((resolve) => setTimeout(resolve, 300));

      // Force position recalculation for arrows
      const chartRect = chartRef.current.getBoundingClientRect();
      const newPositions = new Map<string, { x: number; y: number; width: number; height: number }>();
      entityRefs.current.forEach((el, id) => {
        if (el) {
          const rect = el.getBoundingClientRect();
          newPositions.set(id, {
            x: rect.left - chartRect.left + rect.width / 2,
            y: rect.top - chartRect.top + rect.height / 2,
            width: rect.width,
            height: rect.height,
          });
        }
      });
      setEntityPositions(newPositions);
      await new Promise((resolve) => setTimeout(resolve, 150));

      const dataUrl = await toPng(chartRef.current, {
        backgroundColor: "#ffffff",
        pixelRatio: 2,
        style: { 
          padding: "30px",
        },
      });

      setExpandedNodes(previousExpanded);

      const link = document.createElement("a");
      link.download = "organigramm.png";
      link.href = dataUrl;
      link.click();

      toast.success(t.orgChart.downloadSuccess || "Download erfolgreich!");
    } catch (error) {
      console.error("Error generating image:", error);
      toast.error(t.orgChart.downloadError || "Fehler beim Download");
    }
  };

  const handleExportPDF = async () => {
    if (!chartRef.current) return;

    try {
      const previousExpanded = new Set(expandedNodes);
      setExpandedNodes(new Set(allNodeIds));
      await new Promise((resolve) => setTimeout(resolve, 300));

      // Force position recalculation for arrows
      const chartRect = chartRef.current.getBoundingClientRect();
      const newPositions = new Map<string, { x: number; y: number; width: number; height: number }>();
      entityRefs.current.forEach((el, id) => {
        if (el) {
          const rect = el.getBoundingClientRect();
          newPositions.set(id, {
            x: rect.left - chartRect.left + rect.width / 2,
            y: rect.top - chartRect.top + rect.height / 2,
            width: rect.width,
            height: rect.height,
          });
        }
      });
      setEntityPositions(newPositions);
      await new Promise((resolve) => setTimeout(resolve, 150));

      const dataUrl = await toPng(chartRef.current, {
        backgroundColor: "#ffffff",
        pixelRatio: 3,
        style: { 
          padding: "40px",
          background: "#ffffff",
        },
      });

      setExpandedNodes(previousExpanded);

      const img = new Image();
      img.src = dataUrl;
      await new Promise((resolve) => { img.onload = resolve; });

      // Calculate PDF dimensions
      const margin = 20;
      const maxWidth = 841.89 - margin * 2;
      const maxHeight = 595.28 - margin * 2;
      
      let pdfWidth = img.width / 3;
      let pdfHeight = img.height / 3;
      
      const scaleX = maxWidth / pdfWidth;
      const scaleY = maxHeight / pdfHeight;
      const scale = Math.min(scaleX, scaleY, 1);
      
      pdfWidth *= scale;
      pdfHeight *= scale;

      const pdf = new jsPDF({
        orientation: pdfWidth > pdfHeight ? "landscape" : "portrait",
        unit: "pt",
        format: "a4",
      });

      const xOffset = (pdf.internal.pageSize.getWidth() - pdfWidth) / 2;
      const yOffset = margin;

      pdf.addImage(dataUrl, "PNG", xOffset, yOffset, pdfWidth, pdfHeight);
      pdf.save("organigramm.pdf");

      toast.success(language === "de" ? "PDF exportiert!" : "PDF exported!");
    } catch (error) {
      console.error("Error generating PDF:", error);
      toast.error(language === "de" ? "Fehler beim PDF-Export" : "Error exporting PDF");
    }
  };

  const handleExportPPT = async () => {
    if (!data || levels.length === 0) return;

    try {
      const pptx = new pptxgen();
      pptx.author = "Organigramm Generator";
      pptx.title = "Organigramm";
      pptx.subject = "Unternehmensstruktur";
      pptx.layout = "LAYOUT_WIDE"; // 13.33 x 7.5 inches

      const slide = pptx.addSlide();
      slide.background = { color: "FFFFFF" };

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
          let lineCount = 1; // Name
          if (visibleCategories.has("legalForm") && info.legalForm) lineCount++;
          if (visibleCategories.has("registration") && info.registration) lineCount++;
          if (visibleCategories.has("shareCapital") && info.shareCapital) lineCount++;
          if (visibleCategories.has("address") && info.address) lineCount++;
          if (visibleCategories.has("purpose") && info.purpose) lineCount++;
          if (visibleCategories.has("financialYearEnd") && info.financialYearEnd) lineCount++;
          if (visibleCategories.has("identifiers") && info.identifiers) lineCount += Object.keys(info.identifiers).length;
          if (visibleCategories.has("birthDate") && info.birthDate) lineCount++;
          if (visibleCategories.has("nationality") && info.nationality) lineCount++;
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
          const isUBO = uboIds.has(entity.id);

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

          // Add visible info
          if (visibleCategories.has("legalForm") && info.legalForm) {
            slide.addText(info.legalForm + (info.seat ? ` • Sitz: ${info.seat}` : ""), {
              x: leftMargin,
              y: textY,
              w: textWidth,
              h: 0.18,
              fontSize: 8,
              color: "6B7280",
            });
            textY += 0.18;
          }
          if (visibleCategories.has("registration") && info.registration) {
            addInfoLine("Reg.", info.registration);
          }
          if (visibleCategories.has("shareCapital") && info.shareCapital) {
            addInfoLine("Stammkapital", `${info.shareCapital.amount.toLocaleString("de-DE")} ${info.shareCapital.currency}`);
          }
          if (visibleCategories.has("address") && info.address) {
            addInfoLine("Adresse", info.address);
          }
          if (visibleCategories.has("purpose") && info.purpose) {
            addInfoLine("Zweck", info.purpose.substring(0, 60) + (info.purpose.length > 60 ? "..." : ""));
          }
          if (visibleCategories.has("financialYearEnd") && info.financialYearEnd) {
            addInfoLine("Geschäftsjahresende", info.financialYearEnd);
          }
          if (visibleCategories.has("identifiers") && info.identifiers) {
            Object.entries(info.identifiers).forEach(([key, value]) => {
              addInfoLine(key, value);
            });
          }
          if (visibleCategories.has("birthDate") && info.birthDate) {
            addInfoLine("Geb.", info.birthDate);
          }
          if (visibleCategories.has("nationality") && info.nationality) {
            addInfoLine("Nat.", info.nationality);
          }
        });

        currentY += maxCardHeight + 0.4;
      });

      // Add connectors (vertical lines with arrows) for ownership relationships
      ownershipLinks.forEach((link) => {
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

            // Add percentage label
            if (link.percentage !== undefined) {
              const labelX = (fromCenterX + toCenterX) / 2 - 0.35;
              const labelY = midY - 0.14;

              slide.addShape("roundRect", {
                x: labelX,
                y: labelY,
                w: 0.7,
                h: 0.28,
                fill: { color: "6366F1" },
                rectRadius: 0.1,
              });
              const pctText = Number.isInteger(link.percentage) 
                ? `${link.percentage}%` 
                : `${link.percentage.toFixed(2)}%`;
              slide.addText(pctText, {
                x: labelX,
                y: labelY,
                w: 0.7,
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

      await pptx.writeFile({ fileName: "organigramm.pptx" });
      toast.success(language === "de" ? "PowerPoint exportiert!" : "PowerPoint exported!");
    } catch (error) {
      console.error("Error generating PowerPoint:", error);
      toast.error(language === "de" ? "Fehler beim PowerPoint-Export" : "Error exporting PowerPoint");
    }
  };

  // Get entity positions for drawing arrows
  const [entityPositions, setEntityPositions] = useState<Map<string, { x: number; y: number; width: number; height: number }>>(new Map());
  const entityRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  useEffect(() => {
    const updatePositions = () => {
      if (!chartRef.current) return;
      const chartRect = chartRef.current.getBoundingClientRect();
      const newPositions = new Map<string, { x: number; y: number; width: number; height: number }>();
      
      entityRefs.current.forEach((el, id) => {
        if (el) {
          const rect = el.getBoundingClientRect();
          newPositions.set(id, {
            x: rect.left - chartRect.left + rect.width / 2,
            y: rect.top - chartRect.top + rect.height / 2,
            width: rect.width,
            height: rect.height,
          });
        }
      });
      
      setEntityPositions(newPositions);
    };

    // Update positions after render with multiple passes for stability
    const timeout = setTimeout(updatePositions, 100);
    const timeout2 = setTimeout(updatePositions, 350);
    const timeout3 = setTimeout(updatePositions, 700);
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
      clearTimeout(timeout3);
      window.removeEventListener("resize", updatePositions);
      resizeObserver?.disconnect();
    };
  }, [levels, expandedNodes, chartStyle]);

  const ubos = useMemo(() => {
    return Array.from(uboIds)
      .map((id) => entityMap.get(id))
      .filter(Boolean) as Entity[];
  }, [uboIds, entityMap]);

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

  if (levels.length === 0) {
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
    const isPerson = entityType === "person";
    const isFoundation = entity.name.toLowerCase().includes("stiftung") || entityType === "foundation";
    const isUBO = uboIds.has(entity.id);

    // Extract info using flexible helper
    const info = getEntityInfo(entity);

    // Find owners and owned entities
    const owners = ownershipLinks.filter((l) => l.toId === entity.id);
    const owned = ownershipLinks.filter((l) => l.fromId === entity.id);
    const hasRelationships = owners.length > 0 || owned.length > 0;
    const isExpanded = expandedNodes.has(entity.id);

    // Don't use compact mode anymore - show all info
    const hasLotsOfInfo = Object.keys(info.rawAttributes).length > 3 || info.address || info.registration;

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
            <div className="flex items-center gap-2 mb-1.5">
              <h4 className="font-semibold text-foreground leading-tight" style={{ fontSize: '1em' }}>
                {info.cleanName || entity.name}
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
              {/* Person: birthDate */}
              {visibleCategories.has("birthDate") && info.birthDate && (
                <p>Geb.: {info.birthDate}</p>
              )}
              {/* Person: nationality */}
              {visibleCategories.has("nationality") && info.nationality && (
                <p>Nat.: {info.nationality}</p>
              )}
              {/* Person: roles */}
              {visibleCategories.has("roles") && info.roles && info.roles.length > 0 && (
                <p>{info.roles.join(", ")}</p>
              )}
              {/* Company: legalForm + seat */}
              {((visibleCategories.has("legalForm") && info.legalForm) || (visibleCategories.has("seat") && info.seat)) && (
                <p>
                  {[
                    visibleCategories.has("legalForm") && info.legalForm,
                    visibleCategories.has("seat") && info.seat && `Sitz: ${info.seat}`
                  ].filter(Boolean).join(" • ")}
                </p>
              )}
              {/* Company: registration */}
              {visibleCategories.has("registration") && info.registration && (
                <p>Reg.: {info.registration}</p>
              )}
              {/* Company: shareCapital */}
              {visibleCategories.has("shareCapital") && info.shareCapital && (
                <p>
                  Stammkapital: {info.shareCapital.amount.toLocaleString("de-DE")} {info.shareCapital.currency}
                </p>
              )}
              {/* Company: foundingDate */}
              {visibleCategories.has("foundingDate") && info.foundingDate && (
                <p>Gegründet: {info.foundingDate}</p>
              )}
              {/* Address */}
              {visibleCategories.has("address") && info.address && (
                <p>Adresse: {info.address}</p>
              )}
              {/* Status */}
              {visibleCategories.has("status") && info.status && (
                <p>Status: {info.status}</p>
              )}
              {/* Business Purpose */}
              {visibleCategories.has("purpose") && info.purpose && (
                <p className="max-w-[350px]">Zweck: {info.purpose}</p>
              )}
              {/* Financial Year End */}
              {visibleCategories.has("financialYearEnd") && info.financialYearEnd && (
                <p>Geschäftsjahresende: {info.financialYearEnd}</p>
              )}
              {/* Identifiers (EUID, OENB, etc.) */}
              {visibleCategories.has("identifiers") && info.identifiers && Object.keys(info.identifiers).length > 0 && (
                <div className="space-y-0.5">
                  {Object.entries(info.identifiers).map(([key, value]) => (
                    <p key={key}>
                      {key}: {String(value)}
                    </p>
                  ))}
                </div>
              )}
              {/* Show extra top-level fields from backend that weren't matched to standard fields */}
              {Object.keys(info.extraFields).length > 0 && (
                <div className="space-y-0.5">
                  {Object.entries(info.extraFields)
                    .filter(([key]) => !["entity_type", "entity_id"].includes(key))
                    .map(([key, value]) => {
                      // Format key: snake_case to readable
                      const label = key.replace(/_/g, " ").replace(/\b\w/g, c => c.toUpperCase());
                      return (
                        <p key={key}>
                          <span className="text-muted-foreground/70">{label}:</span> {value}
                        </p>
                      );
                    })}
                </div>
              )}
              {/* Show raw attributes if they exist but no standard fields found */}
              {!info.birthDate && !info.legalForm && !info.registration && !info.address && !info.roles && !info.purpose && Object.keys(info.rawAttributes).length > 0 && Object.keys(info.extraFields).length === 0 && (
                <div className="space-y-1">
                  {Object.entries(info.rawAttributes).map(([key, value]) => (
                    <p key={key}>
                      <span className="text-muted-foreground/70">{key}:</span> {String(value)}
                    </p>
                  ))}
                </div>
              )}
            </div>
          </div>

          {hasRelationships && (
            <div className="shrink-0 rounded-full bg-muted flex items-center justify-center w-6 h-6">
              {isExpanded ? (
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
    
    ownershipLinks.forEach((link, index) => {
      const fromPos = entityPositions.get(link.fromId);
      const toPos = entityPositions.get(link.toId);
      
      if (!fromPos || !toPos) return;

      // Arrow anchors: bottom-center of owner, top-center of owned
      const startX = fromPos.x;
      const startY = fromPos.y + fromPos.height / 2 + 2; // +2 for slight gap below card
      const endX = toPos.x;
      const endY = toPos.y - toPos.height / 2 - 2; // -2 for slight gap above card

      // Control points for curved line
      const midY = (startY + endY) / 2;

      arrows.push(
        <g key={`arrow-${index}`}>
          {/* Line */}
          <path
            d={`M ${startX} ${startY} C ${startX} ${midY}, ${endX} ${midY}, ${endX} ${endY}`}
            fill="none"
            stroke={chartStyle.primaryColor}
            strokeWidth={chartStyle.arrowWidth}
            strokeOpacity="0.7"
            markerEnd="url(#arrowhead)"
          />
          {/* Percentage label */}
          {link.percentage !== undefined && (
            <g>
              <rect
                x={(startX + endX) / 2 - 20}
                y={midY - 10}
                width="40"
                height="20"
                rx="4"
                fill="hsl(var(--background))"
                stroke="hsl(var(--border))"
                strokeWidth="1"
              />
              <text
                x={(startX + endX) / 2}
                y={midY + 4}
                textAnchor="middle"
                fontSize="11"
                fontWeight="600"
                fill={chartStyle.primaryColor}
              >
                {Number.isInteger(link.percentage) ? link.percentage : link.percentage.toFixed(2)}%
              </text>
            </g>
          )}
        </g>
      );
    });

    return arrows;
  };

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
            <Building2 className="w-5 h-5 text-primary" />
          </div>
          <div>
            <h3 className="font-semibold text-foreground">{t.orgChart.title}</h3>
            <p className="text-xs text-muted-foreground">
              {entityMap.size} {t.orgChart.entities} • {ownershipConnectionCount} {t.orgChart.connections}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {/* Filter Button */}
          <Popover>
            <PopoverTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                className="h-8"
              >
                <Filter className="w-4 h-4 mr-1" />
                {language === "de" ? "Filter" : "Filter"}
                {visibleCategories.size < ALL_INFO_CATEGORIES.length && (
                  <span className="ml-1.5 text-[10px] bg-primary text-primary-foreground px-1.5 rounded-full">
                    {visibleCategories.size}/{ALL_INFO_CATEGORIES.length}
                  </span>
                )}
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-64 p-3 bg-popover border border-border shadow-lg z-50" align="end">
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="font-medium text-sm text-foreground">
                    {language === "de" ? "Angezeigte Felder" : "Visible Fields"}
                  </h4>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={toggleAllCategories}
                    className="h-6 text-xs px-2"
                  >
                    {visibleCategories.size === ALL_INFO_CATEGORIES.length
                      ? (language === "de" ? "Keine" : "None")
                      : (language === "de" ? "Alle" : "All")}
                  </Button>
                </div>
                <div className="space-y-2">
                  {ALL_INFO_CATEGORIES.map((category) => (
                    <div key={category} className="flex items-center gap-2">
                      <Checkbox
                        id={category}
                        checked={visibleCategories.has(category)}
                        onCheckedChange={() => toggleCategory(category)}
                      />
                      <label
                        htmlFor={category}
                        className="text-sm text-foreground cursor-pointer select-none"
                      >
                        {INFO_CATEGORY_LABELS[category][language === "de" ? "de" : "en"]}
                      </label>
                    </div>
                  ))}
                </div>
              </div>
            </PopoverContent>
          </Popover>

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
          >
            <Download className="w-4 h-4 mr-1" />
            PNG
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={handleExportPDF}
            className="h-8"
          >
            <FileText className="w-4 h-4 mr-1" />
            PDF
          </Button>

          <Button
            variant="default"
            size="sm"
            onClick={handleExportPPT}
            className="h-8"
          >
            <Presentation className="w-4 h-4 mr-1" />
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
        <div className="flex items-center gap-1.5">
          <div className="w-3 h-3 rounded ring-2 ring-primary ring-offset-1" />
          <span>UBO</span>
        </div>
      </div>

      {/* UBO Section */}
      {ubos.length > 0 && (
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
                  {parseNameAndBirthDate(ubo.name).cleanName || ubo.name}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* DAG Chart */}
      <div
        ref={chartRef}
        className="rounded-xl border border-border bg-card p-6 overflow-x-auto relative"
        style={{ 
          minHeight: levels.length > 1 
            ? `${Math.max(300, levels.length * 200 + 100)}px` 
            : "200px",
          minWidth: "fit-content",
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

        {/* Entity levels - dynamic gap based on entity count */}
        <div 
          className="relative z-10 flex flex-col items-center py-8"
          style={{
            gap: entityMap.size <= 4 ? "100px" : entityMap.size <= 8 ? "140px" : "120px"
          }}
        >
          {levels.map((level, levelIndex) => {
            const entitiesInLevel = level.entityIds.length;
            // Limit entities per row for better layout
            const maxPerRow = entityMap.size > 8 ? 4 : 3;
            
            return (
              <div key={levelIndex} className="flex flex-col items-center w-full">
                {/* Level Label */}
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
                    entityMap.size > 8 ? "gap-3" : "gap-4"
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
  );
};
