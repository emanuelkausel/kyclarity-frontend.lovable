// Plain-language, read-only derivations for the two-step result view.
// Everything is computed from ONE backend target (target-scoped); nothing is
// normalised, invented or written back. Missing evidence stays missing.

import type { CanonicalDocument, CanonicalTarget } from "./extractionAdapter";
import { localizeSourceLabel } from "./resultLabels";
import { deriveSeverity, extractQuality } from "./quality";

type Lang = "de" | "en";
type Loose = Record<string, unknown>;

/** Redaction/anonymisation markers must never reach the primary UI. */
const PLACEHOLDER = /redact|anonymi[sz]|\[[^\]]*\]|^<[^>]*>$|\*{3,}|█|^x{3,}$/i;
export const isPlaceholder = (v: string): boolean => PLACEHOLDER.test(v.trim());
const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() !== "" && !isPlaceholder(v) ? v : null;
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

const OWNERSHIP_TYPES = new Set([
  "owns",
  "shareholder_of",
  "ownership",
  "shareholding",
  "owns_share_capital",
  "limited_partner_of",
  "general_partner_of",
]);

export type AmountRole = "liability" | "capital" | "other";

export interface EvidenceRef {
  sourceDocumentId: string | null;
  sourceFile: string | null;
  page: number | null;
  text: string | null;
}

export interface ParticipationFact {
  key: string;
  holderName: string;
  ownedName: string;
  type: string | null;
  percent: number | null;
  basis: string | null;
  amount: number | null;
  paidAmount: number | null;
  currency: string | null;
  amountKind: string | null;
  amountRole: AmountRole | null;
  evidence: EvidenceRef[];
}

export interface TargetSummary {
  name: string;
  total: number;
  resolved: number;
  openPoint: boolean;
  sentence: string;
}

function entityName(entity: Loose | undefined): string | null {
  if (!entity) return null;
  return str(entity.display_name) ?? str(entity.name) ?? str(entity.canonical_name);
}

function nameIndex(target: CanonicalTarget): Map<string, string> {
  const map = new Map<string, string>();
  for (const e of target.entities as unknown as Loose[]) {
    const id = str(e.id);
    const name = entityName(e);
    if (id && name) map.set(id, name);
  }
  return map;
}

export function targetName(target: CanonicalTarget): string | null {
  return (
    target.displayName ??
    str((target.registrySubject as Loose | null)?.company_name) ??
    (target.targetEntityId ? nameIndex(target).get(target.targetEntityId) ?? null : null)
  );
}

function classifyAmount(rel: Loose): AmountRole | null {
  if (num(rel.amount) === null && num(rel.paid_amount) === null) return null;
  const kind = (str(rel.amount_kind) ?? "").toLowerCase();
  if (/liab|haft/.test(kind)) return "liability";
  if (/capital|contribution|einlage|stamm/.test(kind)) return "capital";
  if (!kind && str(rel.type)?.toLowerCase() === "limited_partner_of") return "liability";
  return "other";
}

function collectEvidence(rel: Loose): EvidenceRef[] {
  const refs = Array.isArray(rel.evidence_references) ? (rel.evidence_references as Loose[]) : [];
  const out: EvidenceRef[] = [];
  const seen = new Set<string>();
  const push = (r: EvidenceRef) => {
    if (!r.sourceDocumentId && !r.sourceFile && r.page === null && !r.text) return;
    const k = JSON.stringify(r);
    if (seen.has(k)) return;
    seen.add(k);
    out.push(r);
  };
  refs.forEach((r) => push({ sourceDocumentId: str(r.source_document_id), sourceFile: str(r.source_file), page: num(r.page), text: str(r.evidence_text) }));
  push({ sourceDocumentId: str(rel.source_document_id), sourceFile: str(rel.source_file), page: num(rel.page), text: str(rel.evidence_text) });
  return out;
}

export function isOwnershipLike(rel: Loose): boolean {
  const type = str(rel.type)?.toLowerCase() ?? "";
  return (
    OWNERSHIP_TYPES.has(type) ||
    str(rel.category)?.toLowerCase() === "ownership" ||
    num(rel.ownership_percent) !== null ||
    classifyAmount(rel) !== null
  );
}

/** Ownership-type facts of exactly this target, in backend order. */
export function getParticipations(target: CanonicalTarget): ParticipationFact[] {
  const names = nameIndex(target);
  return (target.relationships as unknown as Loose[]).filter(isOwnershipLike).map((rel, index) => {
    const fromId = str(rel.from_entity_id);
    const toId = str(rel.to_entity_id);
    return {
      key: `${index}:${str(rel.id) ?? ""}`,
      holderName: (fromId && names.get(fromId)) ?? str(rel.from) ?? "–",
      ownedName: (toId && names.get(toId)) ?? str(rel.to) ?? "–",
      type: str(rel.type),
      percent: num(rel.ownership_percent),
      basis: str(rel.ownership_basis),
      amount: num(rel.amount),
      paidAmount: num(rel.paid_amount),
      currency: str(rel.currency),
      amountKind: str(rel.amount_kind),
      amountRole: classifyAmount(rel),
      evidence: collectEvidence(rel),
    };
  });
}

const ID_LIKE = /^[a-z0-9]+(?:[-_:][a-z0-9]+){2,}$/i;

/** Resolve backend references to names; unnamed references stay unnamed (null). */
function resolveNames(target: CanonicalTarget, refs: string[]): (string | null)[] {
  const names = nameIndex(target);
  return refs.map((r) => names.get(r) ?? (ID_LIKE.test(r) ? null : r));
}

function uboNames(target: CanonicalTarget): string[] {
  const ubo = target.uboAnalysis as Loose | null;
  if (!ubo) return [];
  const lists = ["ownership_ubos", "control_ubos", "foundation_ubos", "ubo_list"]
    .flatMap((k) => (Array.isArray(ubo[k]) ? (ubo[k] as Loose[]) : []));
  return [...new Set(lists.map((u) => str(u.person_name) ?? str(u.canonical_name)).filter((n): n is string => !!n))];
}

function chainIncomplete(target: CanonicalTarget): boolean {
  const ubo = target.uboAnalysis as Loose | null;
  if (!ubo) return false;
  const status = str(ubo.ubo_resolution_status);
  return (
    ubo.ultimate_ownership_chain_complete === false ||
    status === "partial" ||
    status === "unresolved" ||
    status === "fallback_candidate"
  );
}

const list = (items: string[], lang: Lang) =>
  items.length <= 1
    ? items.join("")
    : `${items.slice(0, -1).join(", ")} ${lang === "de" ? "und" : "and"} ${items[items.length - 1]}`;

/** Concrete, evidence-derived next steps. Empty when nothing is open. */
export function getNextSteps(target: CanonicalTarget, lang: Lang): string[] {
  const de = lang === "de";
  const steps: string[] = [];
  const name = targetName(target) ?? (de ? "die Gesellschaft" : "the company");
  const ubo = target.uboAnalysis as Loose | null;
  const upstream = Array.isArray(ubo?.unresolved_upstream_entities)
    ? (ubo!.unresolved_upstream_entities as string[])
    : [];
  const resolved = resolveNames(target, upstream);
  const named = [...new Set(resolved.filter((n): n is string => !!n))];
  const unnamedCount = resolved.filter((n) => !n).length;

  if (named.length > 0) {
    const who = list(named, lang);
    const plural = named.length > 1;
    steps.push(
      de
        ? `Eigentümer von ${who} klären: ${plural ? "je einen" : "einen"} aktuellen Firmenbuchauszug oder ${plural ? "die Gesellschafterlisten" : "die Gesellschafterliste"} hochladen.`
        : `Clarify who owns ${who}: upload a current register extract or shareholder list for ${plural ? "each" : "it"}.`,
    );
  }
  if (unnamedCount > 0) {
    steps.push(
      de
        ? `${unnamedCount === 1 ? "Eine übergeordnete Gesellschaft ist" : `${unnamedCount} übergeordnete Gesellschaften sind`} im Dokument nicht namentlich belegt: Registerunterlagen der nächsten Eigentümerebene beifügen.`
        : `${unnamedCount === 1 ? "One parent company is" : `${unnamedCount} parent companies are`} not named in the document: add register documents for the next ownership level.`,
    );
  }

  const facts = getParticipations(target);
  const liabilityOnly = facts.filter((f) => f.amountRole === "liability" && f.percent === null);
  if (liabilityOnly.length > 0) {
    const holders = [...new Set(liabilityOnly.map((f) => f.holderName))];
    steps.push(
      de
        ? `Gesellschaftsvertrag von ${name} prüfen: Für ${list(holders, lang)} ist nur die Haftsumme belegt, nicht die Beteiligungsquote.`
        : `Review the partnership agreement of ${name}: for ${list(holders, lang)} only the liability amount is evidenced, not the ownership share.`,
    );
  }
  // A role-only duplicate (e.g. "shareholder") of a pair whose share is
  // evidenced elsewhere is not an open point.
  const pairKey = (f: ParticipationFact) => `${f.holderName}\u0000${f.ownedName}`;
  const evidencedPairs = new Set(facts.filter((f) => f.percent !== null).map(pairKey));
  const unknownShare = facts.filter(
    (f) => f.percent === null && f.amountRole !== "liability" && !evidencedPairs.has(pairKey(f)),
  );
  if (unknownShare.length > 0) {
    const holders = [...new Set(unknownShare.map((f) => f.holderName))];
    steps.push(
      de
        ? `Beteiligungsquote von ${list(holders, lang)} belegen, z. B. mit Gesellschafterliste oder Gesellschaftsvertrag.`
        : `Evidence the ownership share of ${list(holders, lang)}, e.g. with a shareholder list or articles of association.`,
    );
  }
  if (steps.length === 0 && chainIncomplete(target)) {
    steps.push(
      de
        ? `Die Eigentümerkette von ${name} ist laut Analyse nicht vollständig geklärt: Registerunterlagen der Gesellschafter beifügen.`
        : `According to the analysis the ownership chain of ${name} is not complete: add register documents of the shareholders.`,
    );
  }
  return steps;
}

export type TargetStatusTone = "complete" | "open" | "review";
export interface TargetStatus { label: string; tone: TargetStatusTone }

/** Count of open upstream ownership chains reported by the backend. */
export function openChainCount(target: CanonicalTarget): number {
  const ubo = target.uboAnalysis as Loose | null;
  const upstream = Array.isArray(ubo?.unresolved_upstream_entities) ? (ubo!.unresolved_upstream_entities as unknown[]) : [];
  return new Set(upstream.filter((u) => typeof u === "string")).size;
}

/**
 * Short status for the company picker. "Complete" only when every shareholding
 * has an evidenced share, nothing is open and quality signals are normal.
 */
export function targetStatus(target: CanonicalTarget, lang: Lang): TargetStatus {
  const de = lang === "de";
  const facts = getParticipations(target);
  const parts: string[] = [];
  const chains = openChainCount(target);
  if (chains > 0) {
    parts.push(de ? `${chains} ${chains === 1 ? "Eigentümerkette" : "Eigentümerketten"} offen` : `${chains} ownership ${chains === 1 ? "chain" : "chains"} open`);
  }
  const pairKey = (f: ParticipationFact) => `${f.holderName}\u0000${f.ownedName}`;
  const evidenced = new Set(facts.filter((f) => f.percent !== null).map(pairKey));
  const shareOpen = facts.some((f) => f.percent === null && !evidenced.has(pairKey(f)));
  if (shareOpen) parts.push(de ? "Beteiligungsquoten offen" : "Ownership shares open");
  if (parts.length === 0 && chainIncomplete(target)) parts.push(de ? "Eigentümerkette offen" : "Ownership chain open");
  if (parts.length > 0) return { label: parts.join(" · "), tone: "open" };
  if (facts.length === 0) return { label: de ? "Keine Beteiligungen belegt" : "No shareholdings evidenced", tone: "review" };
  const severity = deriveSeverity(extractQuality(target.quality as Record<string, unknown> | null));
  if (severity !== "normal") return { label: de ? "Prüfung empfohlen" : "Review recommended", tone: "review" };
  return { label: de ? "Vollständig belegt" : "Fully evidenced", tone: "complete" };
}

export function summarizeTarget(target: CanonicalTarget, lang: Lang): TargetSummary {
  const de = lang === "de";
  const name = targetName(target) ?? (de ? "Unbenannte Gesellschaft" : "Unnamed company");
  const facts = getParticipations(target);
  const resolved = facts.filter((f) => f.percent !== null).length;
  const steps = getNextSteps(target, lang);
  const ubos = uboNames(target);
  const openPoint = steps.length > 0;

  let sentence: string;
  if (facts.length === 0) {
    sentence = de ? "Im Dokument sind keine Beteiligungen belegt." : "No shareholdings are evidenced in the document.";
  } else if (!openPoint) {
    sentence = de
      ? `Alle ${facts.length} Beteiligungen sind belegt${ubos.length ? `; wirtschaftliche Eigentümer: ${list(ubos, lang)}` : ""}.`
      : `All ${facts.length} shareholdings are evidenced${ubos.length ? `; beneficial owners: ${list(ubos, lang)}` : ""}.`;
  } else {
    sentence = de
      ? `${resolved} von ${facts.length} Beteiligungen mit Quote belegt – offen: ${steps[0]}`
      : `${resolved} of ${facts.length} shareholdings evidenced with a share – open: ${steps[0]}`;
  }
  if (facts.length === 0 && openPoint) sentence = `${sentence} ${de ? "Offen" : "Open"}: ${steps[0]}`;
  return { name, total: facts.length, resolved, openPoint, sentence };
}

export function formatAmount(amount: number, currency: string | null, lang: Lang): string {
  const n = new Intl.NumberFormat(lang === "de" ? "de-AT" : "en-GB", { maximumFractionDigits: 2 }).format(amount);
  return currency ? `${n} ${currency}` : n;
}

export interface ResolvedEvidenceSource {
  /** File name of a document belonging to THIS target, or null. */
  label: string | null;
  /** Original session upload, only when correspondence is unambiguous. */
  file: File | null;
}

/**
 * Resolve an evidence reference to a document of the given target and, only if
 * the correspondence is verified, to the original file of this session.
 * References to documents outside the target never expose a file name.
 */
export function resolveEvidenceSource(
  ev: EvidenceRef,
  targetDocuments: CanonicalDocument[],
  sessionFiles: File[],
  /** Number of documents in the whole result; enables the single-upload match. */
  dossierDocumentCount = 0,
): ResolvedEvidenceSource {
  const none = { label: null, file: null };
  let doc: CanonicalDocument | undefined;
  if (ev.sourceDocumentId) {
    doc = targetDocuments.find((d) => d.sourceDocumentId === ev.sourceDocumentId);
  } else if (ev.sourceFile && !isPlaceholder(ev.sourceFile)) {
    const byName = targetDocuments.filter((d) => d.sourceFile === ev.sourceFile);
    doc = byName.length === 1 ? byName[0] : undefined;
  } else if (targetDocuments.length === 1 && dossierDocumentCount === 1) {
    doc = targetDocuments[0];
  }
  if (!doc) return none;
  const pdfs = sessionFiles.filter((f) => f.type === "application/pdf" || /\.pdf$/i.test(f.name));
  const docFile = doc.sourceFile && !isPlaceholder(doc.sourceFile) ? doc.sourceFile : null;
  if (ev.sourceFile && !isPlaceholder(ev.sourceFile) && docFile && ev.sourceFile !== docFile) return none;
  if (!docFile) {
    // File name withheld (retention policy). Correspondence is verified only
    // when this upload had exactly one file and the result exactly one
    // document; never inferred from document order.
    const verified = dossierDocumentCount === 1 && targetDocuments.length === 1 && sessionFiles.length === 1 && pdfs.length === 1;
    return verified ? { label: pdfs[0].name, file: pdfs[0] } : none;
  }
  const matches = pdfs.filter((f) => f.name === docFile);
  return { label: docFile, file: matches.length === 1 ? matches[0] : null };
}

/** Human description of a document without its (possibly withheld) file name. */
export function describeDocument(doc: CanonicalDocument | undefined, lang: Lang): string | null {
  if (!doc) return null;
  const parts = [doc.sourceLabel && !isPlaceholder(doc.sourceLabel) ? localizeSourceLabel(doc.sourceLabel, lang) : null];
  if (doc.asOfDate) {
    const d = new Date(doc.asOfDate);
    if (!Number.isNaN(d.getTime())) {
      parts.push(`${lang === "de" ? "Stand" : "as of"} ${d.toLocaleDateString(lang === "de" ? "de-AT" : "en-GB", { timeZone: "UTC" })}`);
    }
  }
  const out = parts.filter(Boolean).join(" · ");
  return out || null;
}

export function formatPercent(v: number, lang: Lang): string {
  return `${v.toLocaleString(lang === "de" ? "de-AT" : "en-GB", { maximumFractionDigits: 2 })} %`;
}
