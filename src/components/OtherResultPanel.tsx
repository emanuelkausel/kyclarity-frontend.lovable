import { motion } from "framer-motion";
import { ArrowRight, FileQuestion, GitBranch, ShieldCheck, Tag } from "lucide-react";
import { cn } from "@/lib/utils";
import { useLanguage } from "@/contexts/LanguageContext";
import type { CanonicalOther } from "@/lib/extractionAdapter";
import type { Severity } from "@/lib/quality";

interface OtherResultPanelProps {
  result: CanonicalOther;
  severity?: Severity;
}

type CurrentOther = Extract<CanonicalOther, { contract: "current" }>;
type LegacyOther = Extract<CanonicalOther, { contract: "legacy" }>;

interface Fact {
  label: string;
  value: string;
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function optionalFact(label: string, value: unknown): Fact | null {
  if (nonEmptyString(value)) return { label, value };
  if (typeof value === "number" || typeof value === "boolean") {
    return { label, value: String(value) };
  }
  return null;
}

function facts(entries: Array<Fact | null>): Fact[] {
  return entries.filter((entry): entry is Fact => entry !== null);
}

const FactList = ({ entries }: { entries: Fact[] }) => {
  if (entries.length === 0) return null;
  return (
    <dl className="grid gap-x-4 gap-y-1 text-xs sm:grid-cols-2">
      {entries.map((entry) => (
        <div key={`${entry.label}:${entry.value}`} className="min-w-0">
          <dt className="inline text-muted-foreground">{entry.label}: </dt>
          <dd className="inline break-words text-foreground">{entry.value}</dd>
        </div>
      ))}
    </dl>
  );
};

const StringList = ({ values }: { values: string[] | null | undefined }) => {
  if (!values || values.length === 0) return null;
  return (
    <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
      {values.map((value, index) => <li key={`${value}:${index}`}>{value}</li>)}
    </ul>
  );
};

const CurrentOtherResult = ({ result, severity }: { result: CurrentOther; severity: Severity }) => {
  const { language } = useLanguage();
  const de = language === "de";
  const quality = result.quality;
  const graph = result.graph;
  const ubo = result.uboAnalysis;
  const subdued = severity === "danger";

  const graphFacts = graph
    ? facts([
        optionalFact(de ? "Ziel-Entitäts-ID" : "Target entity ID", graph.target_entity_id),
        optionalFact(de ? "Zielauflösung" : "Target resolution", graph.target_resolution_status),
        optionalFact(de ? "Graphtyp" : "Graph type", "graph_type" in graph ? graph.graph_type : null),
        optionalFact(
          de ? "Entitätsauflösung" : "Entity resolution",
          "entity_resolution_confidence" in graph ? graph.entity_resolution_confidence : null,
        ),
        optionalFact(
          de ? "Beziehungsauflösung" : "Relationship resolution",
          graph.relationship_resolution_confidence,
        ),
        optionalFact(
          de ? "Globaler Graphstatus" : "Global graph status",
          "global_graph_status" in graph ? graph.global_graph_status : null,
        ),
        optionalFact(
          de ? "Nur verbundener Teilgraph" : "Connected subgraph only",
          "connected_subgraph_only" in graph ? graph.connected_subgraph_only : null,
        ),
        optionalFact(
          de ? "Zielkandidaten" : "Target candidates",
          "target_candidates" in graph && graph.target_candidates
            ? graph.target_candidates.length
            : null,
        ),
      ])
    : [];

  const qualityFacts = quality
    ? facts([
        optionalFact(de ? "Konfidenz" : "Confidence", quality.confidence),
        optionalFact(de ? "Evidenzstärke" : "Evidence strength", quality.evidence_strength),
        optionalFact(de ? "Evidenzabdeckung" : "Evidence coverage", quality.evidence_coverage),
        optionalFact(de ? "Scope" : "Scope", "scope" in quality ? quality.scope : null),
        optionalFact(de ? "Eingeschränkter Modus" : "Degraded mode", quality.degraded_mode),
      ])
    : [];

  const uboFacts = ubo
    ? facts([
        optionalFact(de ? "UBO-Ziel" : "UBO target", ubo.target_entity),
        optionalFact(de ? "UBO-Ziel-ID" : "UBO target ID", ubo.target_entity_id),
        optionalFact(de ? "Methodenversion" : "Methodology version", ubo.methodology_version),
        optionalFact("UBOs", ubo.ubo_list?.length),
      ])
    : [];

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className={cn(
        "space-y-4 rounded-xl border border-border bg-card p-4",
        subdued && "border-dashed opacity-80",
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <FileQuestion className="h-4 w-4 text-primary" />
        <h3 className="text-sm font-semibold text-foreground">
          {de ? "Strukturiertes sonstiges Ergebnis" : "Structured other result"}
        </h3>
        <span className="rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground">
          {result.entities.length} {de ? "Entitäten" : "entities"}
        </span>
        <span className="rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground">
          {result.relationships.length} {de ? "Beziehungen" : "relationships"}
        </span>
        {result.degradedMode && (
          <span className="rounded-md bg-destructive/10 px-2 py-1 text-xs text-destructive">
            degraded
          </span>
        )}
      </div>

      {result.entities.length > 0 && (
        <section className="space-y-2" aria-labelledby="other-entities-heading">
          <h4 id="other-entities-heading" className="flex items-center gap-2 text-sm font-medium text-foreground">
            <GitBranch className="h-4 w-4 text-primary" />
            {de ? "Entitäten" : "Entities"}
          </h4>
          <div className="grid gap-2 md:grid-cols-2">
            {result.entities.map((entity, index) => {
              const label = entity.display_name ?? entity.name ?? entity.canonical_name ?? entity.id ?? "–";
              const entityFacts = facts([
                optionalFact("ID", entity.id),
                optionalFact(de ? "Typ" : "Type", entity.type),
                optionalFact(de ? "Jurisdiktion" : "Jurisdiction", entity.jurisdiction),
                optionalFact(de ? "Registernummer" : "Registration number", entity.registration_number),
                optionalFact(de ? "Adresse" : "Address", entity.address),
                optionalFact(
                  de ? "Registrierter Sitz" : "Registered seat",
                  "registered_seat" in entity ? entity.registered_seat : null,
                ),
                optionalFact(de ? "Status" : "Status", "status" in entity ? entity.status : null),
                optionalFact(de ? "Konfidenz" : "Confidence", entity.confidence),
                optionalFact(de ? "Scope" : "Scope", "scope" in entity ? entity.scope : null),
                optionalFact(
                  de ? "Provenienz" : "Provenance",
                  "provenance" in entity ? entity.provenance : null,
                ),
                optionalFact(
                  de ? "Quelldokument-ID" : "Source document ID",
                  "source_document_id" in entity ? entity.source_document_id : null,
                ),
                optionalFact(de ? "Seite" : "Page", entity.page),
                optionalFact(
                  de ? "Extraktionsmethode" : "Extraction method",
                  "extraction_method" in entity ? entity.extraction_method : null,
                ),
              ]);
              return (
                <article key={entity.id ?? entity.legacy_id ?? index} className="rounded-lg border border-border bg-background p-3">
                  <h5 className="mb-2 break-words text-sm font-medium text-foreground">{label}</h5>
                  <FactList entries={entityFacts} />
                  {"ambiguity_flags" in entity && <StringList values={entity.ambiguity_flags} />}
                </article>
              );
            })}
          </div>
        </section>
      )}

      {result.relationships.length > 0 && (
        <section className="space-y-2" aria-labelledby="other-relationships-heading">
          <h4 id="other-relationships-heading" className="flex items-center gap-2 text-sm font-medium text-foreground">
            <ArrowRight className="h-4 w-4 text-primary" />
            {de ? "Beziehungen" : "Relationships"}
          </h4>
          <div className="space-y-2">
            {result.relationships.map((relationship, index) => {
              const from = relationship.from_entity_id ?? relationship.from ?? "–";
              const to = relationship.to_entity_id ?? relationship.to ?? "–";
              const relationshipFacts = facts([
                optionalFact("ID", relationship.id),
                optionalFact(de ? "Typ" : "Type", relationship.type),
                optionalFact(
                  de ? "Beteiligung" : "Ownership",
                  relationship.ownership_percent == null ? null : `${relationship.ownership_percent}%`,
                ),
                optionalFact(
                  de ? "Beteiligungsbasis" : "Ownership basis",
                  relationship.ownership_basis,
                ),
                optionalFact(
                  de ? "Auflösungsstatus" : "Resolution status",
                  "resolution_status" in relationship ? relationship.resolution_status : null,
                ),
                optionalFact(
                  de ? "Auflösungskonfidenz" : "Resolution confidence",
                  "resolution_confidence" in relationship ? relationship.resolution_confidence : null,
                ),
                optionalFact(de ? "Konfidenz" : "Confidence", relationship.confidence),
                optionalFact(
                  de ? "Scope" : "Scope",
                  "scope" in relationship ? relationship.scope : null,
                ),
                optionalFact(
                  de ? "Provenienz" : "Provenance",
                  "provenance" in relationship ? relationship.provenance : null,
                ),
                optionalFact(
                  de ? "Quelldokument-ID" : "Source document ID",
                  "source_document_id" in relationship ? relationship.source_document_id : null,
                ),
                optionalFact(de ? "Seite" : "Page", relationship.page),
                optionalFact(
                  de ? "Extraktionsmethode" : "Extraction method",
                  "extraction_method" in relationship ? relationship.extraction_method : null,
                ),
              ]);
              return (
                <article key={relationship.id ?? relationship.legacy_id ?? index} className="rounded-lg border border-border bg-background p-3">
                  <div className="mb-2 flex flex-wrap items-center gap-2 text-sm text-foreground">
                    <span className="break-all">{from}</span>
                    <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    <span className="break-all">{to}</span>
                  </div>
                  <FactList entries={relationshipFacts} />
                  {"ambiguity_flags" in relationship && <StringList values={relationship.ambiguity_flags} />}
                </article>
              );
            })}
          </div>
        </section>
      )}

      {graph && (
        <section className="space-y-2 rounded-lg border border-border bg-background p-3">
          <h4 className="flex items-center gap-2 text-sm font-medium text-foreground">
            <GitBranch className="h-4 w-4 text-primary" />
            {de ? "Graph" : "Graph"}
          </h4>
          <FactList entries={graphFacts} />
          {"confidence_dimensions" in graph && graph.confidence_dimensions && (
            <FactList
              entries={Object.entries(graph.confidence_dimensions).flatMap(([label, value]) => {
                const fact = optionalFact(label, value);
                return fact ? [fact] : [];
              })}
            />
          )}
        </section>
      )}

      {ubo && (
        <section className="space-y-2 rounded-lg border border-border bg-background p-3">
          <h4 className="text-sm font-medium text-foreground">{de ? "UBO-Analyse" : "UBO analysis"}</h4>
          <FactList entries={uboFacts} />
          <StringList values={ubo.notes} />
          <StringList values={ubo.unresolved_ambiguities} />
        </section>
      )}

      {quality && (
        <section className="space-y-2 rounded-lg border border-border bg-background p-3">
          <h4 className="flex items-center gap-2 text-sm font-medium text-foreground">
            <ShieldCheck className="h-4 w-4 text-primary" />
            {de ? "Qualität" : "Quality"}
          </h4>
          <FactList entries={qualityFacts} />
          {"confidence_dimensions" in quality && quality.confidence_dimensions && (
            <FactList
              entries={Object.entries(quality.confidence_dimensions).flatMap(([label, value]) => {
                const fact = optionalFact(label, value);
                return fact ? [fact] : [];
              })}
            />
          )}
          {"degraded_reasons" in quality && <StringList values={quality.degraded_reasons} />}
          <StringList values={quality.ambiguity_flags} />
          {"failure_categories" in quality && <StringList values={quality.failure_categories} />}
        </section>
      )}

      {result.entities.length === 0 && result.relationships.length === 0 && !graph && !quality && !ubo && (
        <p className="text-sm text-muted-foreground">
          {de
            ? "Für dieses strukturierte sonstige Ergebnis wurden keine Graphdaten zurückgegeben."
            : "No graph data was returned for this structured other result."}
        </p>
      )}
    </motion.div>
  );
};

const LegacyOtherResult = ({ result, severity }: { result: LegacyOther; severity: Severity }) => {
  const { language } = useLanguage();
  const de = language === "de";
  const subdued = severity === "danger";
  const hasContent =
    !!result.summary || !!result.documentKind || result.categories.length > 0 || result.notes.length > 0;

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className={cn(
        "space-y-3 rounded-xl border border-border bg-card p-4",
        subdued && "border-dashed opacity-80",
      )}
    >
      <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
        <FileQuestion className="h-4 w-4 text-primary" />
        {de ? "Sonstiges Dokument (Legacy)" : "Other document (legacy)"}
      </h3>

      {result.documentKind && (
        <p className="text-sm text-foreground">
          <span className="text-muted-foreground">{de ? "Dokumentart: " : "Document kind: "}</span>
          {result.documentKind}
        </p>
      )}

      {result.summary && <p className="text-sm text-muted-foreground">{result.summary}</p>}

      {result.categories.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {result.categories.map((category, index) => (
            <li
              key={`${category}:${index}`}
              className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground"
            >
              <Tag className="h-3 w-3" />
              {category}
            </li>
          ))}
        </ul>
      )}

      <StringList values={result.notes} />

      {!hasContent && (
        <p className="text-sm text-muted-foreground">
          {de
            ? "Das Legacy-Ergebnis enthält keine darstellbaren Zusammenfassungsfelder."
            : "The legacy result contains no presentable summary fields."}
        </p>
      )}
    </motion.div>
  );
};

/** Current Other is graph-shaped; only Legacy Other uses summary fields. */
export const OtherResultPanel = ({ result, severity = "normal" }: OtherResultPanelProps) =>
  result.contract === "current"
    ? <CurrentOtherResult result={result} severity={severity} />
    : <LegacyOtherResult result={result} severity={severity} />;
