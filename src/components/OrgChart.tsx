import { useMemo, useState, useRef, useEffect } from "react";
import { Building2, User, ChevronDown, ChevronUp, Users, Landmark, Download, Maximize2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { useLanguage } from "@/contexts/LanguageContext";
import { Button } from "@/components/ui/button";
import { toPng } from "html-to-image";
import { toast } from "sonner";

interface Entity {
  id: string;
  type: string;
  name: string;
  registration?: string;
  address?: string;
  addresses?: string[];
  identifiers?: Record<string, string>;
}

interface Relationship {
  type: string;
  from: string;
  to: string;
  percentage?: number;
}

interface OrgChartData {
  entities: Entity[];
  relationships: Relationship[];
}

interface OrgChartProps {
  data: OrgChartData | null;
}

interface TreeNode {
  entity: Entity;
  children: { node: TreeNode; percentage?: number; relationshipType: string }[];
  isUBO?: boolean;
}

export const OrgChart = ({ data }: OrgChartProps) => {
  const { t } = useLanguage();
  const [expandedNodes, setExpandedNodes] = useState<Set<string>>(new Set());
  const [allExpanded, setAllExpanded] = useState(true);
  const chartRef = useRef<HTMLDivElement>(null);

  const { tree, ubos, allNodeIds } = useMemo(() => {
    if (!data) return { tree: null, ubos: [], allNodeIds: [] };

    const entityMap = new Map<string, Entity>();
    data.entities.forEach((e) => entityMap.set(e.id, e));

    // Find ownership relationships
    const ownershipRels = data.relationships.filter(
      (r) => r.type === "ownership" && r.percentage
    );

    // Find UBOs
    const uboRels = data.relationships.filter((r) => r.type === "ubo_of");
    const uboIds = new Set(uboRels.map((r) => r.from));
    const ubos = Array.from(uboIds)
      .map((id) => entityMap.get(id))
      .filter(Boolean) as Entity[];

    // Build tree: find root companies (companies that own others but are not owned)
    const ownedCompanies = new Set(ownershipRels.map((r) => r.to));
    const owningCompanies = new Set(ownershipRels.map((r) => r.from));
    
    // Find top-level holding companies (foundations/stiftungen that own others)
    const topLevelOwners = Array.from(owningCompanies).filter(
      (id) => !ownedCompanies.has(id)
    );

    // Collect all node IDs for expand all functionality
    const allNodeIds: string[] = [];

    // Build tree recursively
    const buildTree = (entityId: string, visited: Set<string>): TreeNode | null => {
      if (visited.has(entityId)) return null;
      visited.add(entityId);

      const entity = entityMap.get(entityId);
      if (!entity) return null;

      allNodeIds.push(entityId);

      const childRels = ownershipRels.filter((r) => r.from === entityId);
      const children = childRels
        .map((rel) => {
          const childNode = buildTree(rel.to, new Set(visited));
          if (childNode) {
            return {
              node: childNode,
              percentage: rel.percentage,
              relationshipType: rel.type,
            };
          }
          return null;
        })
        .filter(Boolean) as { node: TreeNode; percentage?: number; relationshipType: string }[];

      return {
        entity,
        children,
        isUBO: uboIds.has(entityId),
      };
    };

    const trees = topLevelOwners
      .map((id) => buildTree(id, new Set()))
      .filter(Boolean) as TreeNode[];

    return { tree: trees, ubos, allNodeIds };
  }, [data]);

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
      // Temporarily expand all nodes for complete screenshot
      const previousExpanded = new Set(expandedNodes);
      setExpandedNodes(new Set(allNodeIds));
      
      // Wait for render
      await new Promise(resolve => setTimeout(resolve, 100));

      const dataUrl = await toPng(chartRef.current, {
        backgroundColor: "#ffffff",
        pixelRatio: 2,
        style: {
          padding: "20px",
        },
      });

      // Restore previous state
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

  // Check if there are any trees to display
  if (!tree || tree.length === 0) {
    return (
      <div className="rounded-xl border border-border bg-card p-8 text-center">
        <div className="flex flex-col items-center gap-3 text-muted-foreground">
          <div className="w-12 h-12 rounded-xl bg-muted flex items-center justify-center">
            <Building2 className="w-6 h-6" />
          </div>
          <p className="text-sm">{t.orgChart.noStructure || "Keine Eigentümerstruktur gefunden"}</p>
          <p className="text-xs">
            {data.entities.length} {t.orgChart.entities}, {data.relationships.filter(r => r.type === "ownership").length} {t.orgChart.connections}
          </p>
        </div>
      </div>
    );
  }

  const renderNode = (
    treeNode: TreeNode,
    depth: number = 0,
    percentage?: number,
    isLast: boolean = true
  ) => {
    const { entity, children, isUBO } = treeNode;
    const hasChildren = children.length > 0;
    const isExpanded = expandedNodes.has(entity.id);
    const isPerson = entity.type === "person";
    const isFoundation = entity.name.toLowerCase().includes("stiftung") || entity.type === "foundation";

    return (
      <div key={entity.id} className="relative">
        {/* Connection line from parent */}
        {depth > 0 && (
          <div className="absolute left-0 top-0 flex items-center">
            <div className="w-8 h-px bg-border" />
            {percentage && (
              <span className="absolute -top-5 left-2 text-xs font-semibold text-primary bg-background px-1.5 py-0.5 rounded border border-border">
                {percentage}%
              </span>
            )}
          </div>
        )}

        {/* Node card */}
        <div
          className={cn(
            "relative rounded-lg border-2 p-4 transition-all duration-200 cursor-pointer hover:shadow-card-hover",
            depth > 0 && "ml-12",
            isPerson
              ? "bg-gradient-to-br from-secondary to-background border-secondary-foreground/20"
              : isFoundation
              ? "bg-gradient-to-br from-primary/10 to-card border-primary/30"
              : "bg-card border-border hover:border-primary/50",
            isUBO && "ring-2 ring-primary ring-offset-2 ring-offset-background"
          )}
          onClick={() => hasChildren && toggleNode(entity.id)}
        >
          <div className="flex items-start gap-3">
            {/* Icon */}
            <div
              className={cn(
                "w-10 h-10 rounded-lg flex items-center justify-center shrink-0",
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

            {/* Content */}
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 mb-1">
                <h4 className="font-semibold text-foreground text-sm leading-tight truncate">
                  {entity.name}
                </h4>
                {isUBO && (
                  <span className="shrink-0 text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-primary text-primary-foreground">
                    UBO
                  </span>
                )}
              </div>

              {/* Details */}
              <div className="space-y-0.5">
                {entity.registration && (
                  <p className="text-xs text-muted-foreground truncate">
                    {entity.registration}
                  </p>
                )}
                {entity.address && (
                  <p className="text-xs text-muted-foreground truncate">
                    {entity.address}
                  </p>
                )}
                {entity.addresses?.[0] && !entity.address && (
                  <p className="text-xs text-muted-foreground truncate">
                    {entity.addresses[0]}
                  </p>
                )}
              </div>
            </div>

            {/* Expand button */}
            {hasChildren && (
              <div className="shrink-0 w-6 h-6 rounded-full bg-muted flex items-center justify-center">
                {isExpanded ? (
                  <ChevronUp className="w-4 h-4 text-muted-foreground" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-muted-foreground" />
                )}
              </div>
            )}
          </div>

          {/* Children count badge */}
          {hasChildren && !isExpanded && (
            <div className="absolute -bottom-2 left-1/2 -translate-x-1/2 text-[10px] font-medium bg-muted text-muted-foreground px-2 py-0.5 rounded-full border border-border">
              {children.length} {children.length === 1 ? t.orgChart.subsidiary : t.orgChart.subsidiaries}
            </div>
          )}
        </div>

        {/* Children */}
        {hasChildren && isExpanded && (
          <div className="mt-4 space-y-4 relative">
            {/* Vertical connection line */}
            <div className="absolute left-6 top-0 bottom-4 w-px bg-border" />
            
            {children.map((child, index) => (
              <div key={child.node.entity.id} className="relative pl-6">
                {/* Horizontal connector */}
                <div className="absolute left-6 top-8 w-6 h-px bg-border" />
                {renderNode(
                  child.node,
                  depth + 1,
                  child.percentage,
                  index === children.length - 1
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    );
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
              {data.entities.length} {t.orgChart.entities} • {data.relationships.filter(r => r.type === "ownership").length} {t.orgChart.connections}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {/* Expand/Collapse All */}
          <Button
            variant="outline"
            size="sm"
            onClick={toggleExpandAll}
            className="h-8"
          >
            <Maximize2 className="w-4 h-4 mr-1" />
            {allExpanded ? (t.orgChart.collapseAll || "Einklappen") : (t.orgChart.expandAll || "Aufklappen")}
          </Button>

          {/* Download Button */}
          <Button
            variant="default"
            size="sm"
            onClick={handleDownload}
            className="h-8"
          >
            <Download className="w-4 h-4 mr-1" />
            {t.orgChart.download || "Download PNG"}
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
                  {ubo.name}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Tree */}
      <div 
        ref={chartRef}
        className="rounded-xl border border-border bg-card p-6 overflow-x-auto"
      >
        <div className="min-w-[400px] space-y-6">
          {tree.map((rootNode) => renderNode(rootNode))}
        </div>
      </div>
    </div>
  );
};
