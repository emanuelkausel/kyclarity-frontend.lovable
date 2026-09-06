import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { readFileSync } from "node:fs";
import JSZip from "jszip";
import { describe, expect, it, vi } from "vitest";
import { adaptExtraction } from "@/lib/extractionAdapter";
import { formatOrgChartEdgeLabel } from "@/lib/orgChartRelationships";
import {
  createOrgChartPdf,
  createOrgChartPresentation,
  decodePngDimensions,
  ORG_CHART_PDF_FILE_NAME,
  ORG_CHART_PNG_FILE_NAME,
  ORG_CHART_PPTX_FILE_NAME,
  saveOrgChartPdf,
  saveOrgChartPresentation,
  withTemporaryOrgChartExportState,
} from "@/lib/orgChartExport";

// Generated offline with fast-png from one opaque red pixel. This is an export
// input only; it is not a synthetic Current backend payload.
const ONE_PIXEL_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4XmP4z8DwHwAFAAH/NQZ7kgAAAABJRU5ErkJggg==";

function backendValidatedCorporateResult() {
  const raw = JSON.parse(
    readFileSync(
      new URL("../../tests/fixtures/current_contract/corporate.json", import.meta.url),
      "utf8",
    ),
  ) as unknown;
  const adapted = adaptExtraction(raw);
  if (!adapted.ok || adapted.model.contract !== "current" || !adapted.model.corporate) {
    throw new Error("backend-validated corporate fixture rejected by frontend contract");
  }
  return adapted.model.corporate;
}

function fakeImage(width = 0, height = 0): HTMLImageElement {
  return {
    height,
    naturalHeight: height,
    naturalWidth: width,
    onerror: null,
    onload: null,
    src: "",
    width,
  } as unknown as HTMLImageElement;
}

describe("org-chart PDF export", () => {
  it("creates a real one-page PDF through the PNG addImage path", () => {
    const pdf = createOrgChartPdf(ONE_PIXEL_PNG, 1, 1);
    const bytes = new Uint8Array(pdf.output("arraybuffer"));
    const documentText = new TextDecoder().decode(bytes);

    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
    expect(pdf.getNumberOfPages()).toBe(1);
    expect(documentText).toContain("/Subtype /Image");
    expect(bytes.byteLength).toBeGreaterThan(1_000);
  });

  it("fails closed for non-PNG data and invalid dimensions", () => {
    for (const payload of [
      "data:image/jpeg;base64,SYNTHETIC",
      "data:image/png;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+",
      "data:image/png;base64,JVBERi0xLjQKMSAwIG9iago=",
      "data:image/png;base64,iVBORw0KGgo<script>",
    ]) {
      expect(() => createOrgChartPdf(payload, 1, 1)).toThrow(
        "Chart export requires a PNG image",
      );
    }
    expect(() => createOrgChartPdf(ONE_PIXEL_PNG, 0, 1)).toThrow(
      "Chart image has invalid dimensions",
    );
    expect(() => createOrgChartPdf(ONE_PIXEL_PNG, 1, Number.NaN)).toThrow(
      "Chart image has invalid dimensions",
    );
  });

  it("uses only the generic constant PDF filename", () => {
    const save = vi.fn();
    saveOrgChartPdf({ save } as unknown as Parameters<typeof saveOrgChartPdf>[0]);
    expect(save).toHaveBeenCalledOnce();
    expect(save).toHaveBeenCalledWith(ORG_CHART_PDF_FILE_NAME);
  });
});

describe("org-chart image decoding", () => {
  it("resolves decoded natural dimensions and removes event handlers", async () => {
    const image = fakeImage(640, 360);
    const decoded = decodePngDimensions(ONE_PIXEL_PNG, {
      createImage: () => image,
      timeoutMs: 100,
    });

    (image.onload as () => void)();

    await expect(decoded).resolves.toEqual({ width: 640, height: 360 });
    expect(image.onload).toBeNull();
    expect(image.onerror).toBeNull();
  });

  it("rejects decode errors with a static, payload-free error", async () => {
    const image = fakeImage();
    const decoded = decodePngDimensions(ONE_PIXEL_PNG, {
      createImage: () => image,
      timeoutMs: 100,
    });

    (image.onerror as () => void)();

    await expect(decoded).rejects.toThrow("Unable to decode chart image");
    await decoded.catch((error: unknown) => {
      expect(String(error)).not.toContain(ONE_PIXEL_PNG);
    });
  });

  it("rejects a stalled decode after the bounded timeout", async () => {
    vi.useFakeTimers();
    try {
      const image = fakeImage();
      const decoded = decodePngDimensions(ONE_PIXEL_PNG, {
        createImage: () => image,
        timeoutMs: 25,
      });
      const rejection = expect(decoded).rejects.toThrow("Chart image decoding timed out");

      await vi.advanceTimersByTimeAsync(25);
      await rejection;
      expect(image.onload).toBeNull();
      expect(image.onerror).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("temporary org-chart export state", () => {
  it("restores expansion, zoom and pan in finally when capture fails", async () => {
    const expandedCalls: Set<string>[] = [];
    const zoomCalls: number[] = [];
    const panCalls: Array<{ x: number; y: number }> = [];

    await expect(
      withTemporaryOrgChartExportState({
        currentExpandedNodes: new Set(["synthetic-before"]),
        allNodeIds: ["synthetic-a", "synthetic-b"],
        currentZoom: 0.75,
        currentPan: { x: 12, y: -4 },
        setExpandedNodes: (value) => expandedCalls.push(value),
        setZoom: (value) => zoomCalls.push(value),
        setPan: (value) => panCalls.push(value),
        waitForRender: async () => undefined,
        action: async () => {
          throw new Error("SYNTHETIC_RAW_CAPTURE_ERROR");
        },
      }),
    ).rejects.toThrow("SYNTHETIC_RAW_CAPTURE_ERROR");

    expect(expandedCalls).toEqual([
      new Set(["synthetic-a", "synthetic-b"]),
      new Set(["synthetic-before"]),
    ]);
    expect(zoomCalls).toEqual([1, 0.75]);
    expect(panCalls).toEqual([
      { x: 0, y: 0 },
      { x: 12, y: -4 },
    ]);
  });

  it("does not capture or restore stale state after a target change", async () => {
    let current = true;
    const action = vi.fn(async () => "unused");
    const setExpandedNodes = vi.fn();
    const setZoom = vi.fn();
    const setPan = vi.fn();

    await expect(
      withTemporaryOrgChartExportState({
        currentExpandedNodes: new Set(["old-target"]),
        allNodeIds: ["old-target"],
        currentZoom: 0.5,
        currentPan: { x: 8, y: 9 },
        setExpandedNodes,
        setZoom,
        setPan,
        waitForRender: async () => {
          current = false;
        },
        isCurrent: () => current,
        action,
      }),
    ).rejects.toThrow("Chart export was superseded");

    expect(action).not.toHaveBeenCalled();
    expect(setExpandedNodes).toHaveBeenCalledOnce();
    expect(setExpandedNodes).toHaveBeenCalledWith(new Set(["old-target"]));
    expect(setZoom).toHaveBeenCalledOnce();
    expect(setZoom).toHaveBeenCalledWith(1);
    expect(setPan).toHaveBeenCalledOnce();
    expect(setPan).toHaveBeenCalledWith({ x: 0, y: 0 });
  });
});

describe("org-chart PPTX export", () => {
  it("writes a real text-and-shape-only PPTX from backend-validated fixture values", async () => {
    const corporate = backendValidatedCorporateResult();
    const { presentation, slide } = createOrgChartPresentation();
    const entityNames = corporate.entities.map(
      (entity) => entity.display_name || entity.name || entity.id || "",
    );
    const relationshipLabels = corporate.relationships.map((relationship) =>
      formatOrgChartEdgeLabel(
        relationship.type || "",
        relationship.ownership_percent ?? undefined,
        "en",
      ),
    );

    entityNames.forEach((name, index) => {
      slide.addText(name, { x: 0.5, y: 0.5 + index * 0.35, w: 4, h: 0.3 });
    });
    relationshipLabels.forEach((label, index) => {
      slide.addText(label, { x: 5, y: 0.5 + index * 0.35, w: 3, h: 0.3 });
    });
    slide.addShape("line", {
      x: 4.5,
      y: 0.5,
      w: 0.4,
      h: 0.4,
      line: { color: "6366F1" },
    });
    // Plain presentation text, not a backend payload, exercises OOXML escaping.
    slide.addText("SYNTHETIC <&> \" '", { x: 0.5, y: 4, w: 4, h: 0.3 });

    const output = await presentation.write({ outputType: "uint8array" });
    if (!(output instanceof Uint8Array)) {
      throw new Error("PptxGenJS returned an unexpected output type");
    }
    const archive = await JSZip.loadAsync(output);
    const slideFile = archive.file("ppt/slides/slide1.xml");
    if (!slideFile) throw new Error("PPTX slide is missing");
    const slideXml = await slideFile.async("string");
    const mediaFiles = Object.keys(archive.files).filter(
      (name) => name.startsWith("ppt/media/") && !archive.files[name].dir,
    );

    expect(archive.file("[Content_Types].xml")).not.toBeNull();
    expect(archive.file("ppt/presentation.xml")).not.toBeNull();
    entityNames.forEach((name) => expect(slideXml).toContain(name));
    relationshipLabels.forEach((label) => expect(slideXml).toContain(label));
    expect(relationshipLabels).toContain("Owns · 100%");
    expect(relationshipLabels).toContain("Shareholder");
    expect(new Set(relationshipLabels).size).toBe(2);
    expect(slideXml).not.toContain("SYNTHETIC <&>");
    expect(slideXml).toContain("SYNTHETIC &lt;&amp;&gt;");
    expect(slideXml).not.toContain("synthetic-corporate-register.txt");
    expect(mediaFiles).toEqual([]);
  });

  it("uses only the generic constant PPTX filename", async () => {
    const writeFile = vi.fn(async () => ORG_CHART_PPTX_FILE_NAME);
    await saveOrgChartPresentation({
      writeFile,
    } as unknown as Parameters<typeof saveOrgChartPresentation>[0]);
    expect(writeFile).toHaveBeenCalledOnce();
    expect(writeFile).toHaveBeenCalledWith({ fileName: ORG_CHART_PPTX_FILE_NAME });
  });
});

describe("export dependency reachability", () => {
  it("keeps image-size and untrusted-image PPTX APIs outside the production path", () => {
    const require = createRequire(import.meta.url);
    const cjsEntry = require.resolve("pptxgenjs");
    const packageRoot = resolve(dirname(cjsEntry), "..");
    const packageMetadata = JSON.parse(
      readFileSync(resolve(packageRoot, "package.json"), "utf8"),
    ) as {
      browser?: Record<string, unknown>;
      dependencies?: Record<string, string>;
    };
    const cjsSource = readFileSync(cjsEntry, "utf8");
    const esmSource = readFileSync(resolve(packageRoot, "dist/pptxgen.es.js"), "utf8");
    const orgChartSource = readFileSync(
      new URL("../components/OrgChart.tsx", import.meta.url),
      "utf8",
    );

    if (packageMetadata.dependencies?.["image-size"]) {
      expect(packageMetadata.browser?.["image-size"]).toBe(false);
    }
    expect(cjsSource).not.toMatch(/require\s*\(\s*["']image-size["']\s*\)/);
    expect(esmSource).not.toMatch(/from\s+["']image-size["']/);
    expect(orgChartSource).not.toMatch(/\.addImage\s*\(/);
    expect(orgChartSource.match(/skipFonts:\s*true/g)).toHaveLength(2);
  });

  it("keeps every vulnerable jsPDF/DOMPurify sink unreachable", () => {
    const exportSource = readFileSync(new URL("./orgChartExport.ts", import.meta.url), "utf8");
    const orgChartSource = readFileSync(
      new URL("../components/OrgChart.tsx", import.meta.url),
      "utf8",
    );
    const productionSource = `${exportSource}\n${orgChartSource}`;

    expect(exportSource).toMatch(/\.addImage\s*\([\s\S]*?["']PNG["']/);
    expect(exportSource).toMatch(/pdf\.save\(ORG_CHART_PDF_FILE_NAME\)/);
    expect(productionSource).not.toMatch(/\.html\s*\(/);
    expect(productionSource).not.toMatch(/\.createAnnotation\s*\(/);
    expect(productionSource).not.toMatch(/\.output\s*\(/);
    expect(productionSource).not.toMatch(
      /pdfobjectnewwindow|pdfjsnewwindow|dataurlnewwindow/i,
    );
    expect(productionSource).not.toMatch(/DOMPurify|IN_PLACE|ADD_TAGS/);
    expect(orgChartSource).not.toMatch(/catch\s*\([^)]/);
  });

  it("keeps every exported filename independent of source or entity names", () => {
    expect([
      ORG_CHART_PNG_FILE_NAME,
      ORG_CHART_PDF_FILE_NAME,
      ORG_CHART_PPTX_FILE_NAME,
    ]).toEqual(["organigramm.png", "organigramm.pdf", "organigramm.pptx"]);
  });
});
