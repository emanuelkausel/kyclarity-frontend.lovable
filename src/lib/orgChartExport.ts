import jsPDF from "jspdf";
import PptxGenJS from "pptxgenjs";

export const ORG_CHART_PNG_FILE_NAME = "organigramm.png";
export const ORG_CHART_PDF_FILE_NAME = "organigramm.pdf";
export const ORG_CHART_PPTX_FILE_NAME = "organigramm.pptx";
export const ORG_CHART_IMAGE_DECODE_TIMEOUT_MS = 10_000;
export const ORG_CHART_RENDER_SETTLE_MS = 400;

const PDF_MARGIN_POINTS = 20;
const PDF_POINTS_PER_CAPTURE_PIXEL = 1 / 3;

function isPngDataUrl(value: string): boolean {
  // html-to-image emits an unwrapped Base64 data URL. Requiring the PNG magic
  // bytes keeps HTML, SVG, JPEG and PDF/object payloads out of jsPDF entirely.
  return /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(value);
}

function requirePngDataUrl(value: string): void {
  if (!isPngDataUrl(value)) {
    throw new Error("Chart export requires a PNG image");
  }
}

function requirePositiveDimension(value: number): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error("Chart image has invalid dimensions");
  }
}

export function createOrgChartPdf(
  pngDataUrl: string,
  pixelWidth: number,
  pixelHeight: number,
): jsPDF {
  requirePngDataUrl(pngDataUrl);
  requirePositiveDimension(pixelWidth);
  requirePositiveDimension(pixelHeight);

  const orientation = pixelWidth > pixelHeight ? "landscape" : "portrait";
  const pdf = new jsPDF({
    orientation,
    unit: "pt",
    format: "a4",
  });

  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const maxWidth = pageWidth - PDF_MARGIN_POINTS * 2;
  const maxHeight = pageHeight - PDF_MARGIN_POINTS * 2;
  let pdfWidth = pixelWidth * PDF_POINTS_PER_CAPTURE_PIXEL;
  let pdfHeight = pixelHeight * PDF_POINTS_PER_CAPTURE_PIXEL;
  const scale = Math.min(maxWidth / pdfWidth, maxHeight / pdfHeight, 1);

  pdfWidth *= scale;
  pdfHeight *= scale;

  const xOffset = (pageWidth - pdfWidth) / 2;
  pdf.addImage(
    pngDataUrl,
    "PNG",
    xOffset,
    PDF_MARGIN_POINTS,
    pdfWidth,
    pdfHeight,
  );

  return pdf;
}

export function saveOrgChartPdf(pdf: jsPDF): void {
  pdf.save(ORG_CHART_PDF_FILE_NAME);
}

export type OrgChartPresentation = InstanceType<typeof PptxGenJS>;

export function createOrgChartPresentation(): {
  presentation: OrgChartPresentation;
  slide: ReturnType<OrgChartPresentation["addSlide"]>;
} {
  const presentation = new PptxGenJS();
  presentation.author = "Organigramm Generator";
  presentation.title = "Organigramm";
  presentation.subject = "Unternehmensstruktur";
  presentation.layout = "LAYOUT_WIDE";

  const slide = presentation.addSlide();
  slide.background = { color: "FFFFFF" };
  return { presentation, slide };
}

export async function saveOrgChartPresentation(
  presentation: OrgChartPresentation,
): Promise<void> {
  await presentation.writeFile({ fileName: ORG_CHART_PPTX_FILE_NAME });
}

interface DecodeImageOptions {
  timeoutMs?: number;
  createImage?: () => HTMLImageElement;
}

export function decodePngDimensions(
  pngDataUrl: string,
  options: DecodeImageOptions = {},
): Promise<{ width: number; height: number }> {
  requirePngDataUrl(pngDataUrl);
  const timeoutMs = options.timeoutMs ?? ORG_CHART_IMAGE_DECODE_TIMEOUT_MS;

  return new Promise((resolve, reject) => {
    let image: HTMLImageElement;
    try {
      image = options.createImage?.() ?? new Image();
    } catch {
      reject(new Error("Unable to initialize chart image decoding"));
      return;
    }

    let settled = false;
    const finish = (
      result:
        | { ok: true; width: number; height: number }
        | { ok: false; message: string },
    ) => {
      if (settled) return;
      settled = true;
      globalThis.clearTimeout(timeout);
      image.onload = null;
      image.onerror = null;
      if (result.ok === true) {
        resolve({ width: result.width, height: result.height });
      } else {
        reject(new Error(result.message));
      }
    };

    const timeout = globalThis.setTimeout(() => {
      finish({ ok: false, message: "Chart image decoding timed out" });
    }, timeoutMs);

    image.onload = () => {
      const width = image.naturalWidth || image.width;
      const height = image.naturalHeight || image.height;
      if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) {
        finish({ ok: false, message: "Chart image has invalid dimensions" });
        return;
      }
      finish({ ok: true, width, height });
    };
    image.onerror = () => {
      finish({ ok: false, message: "Unable to decode chart image" });
    };

    try {
      image.src = pngDataUrl;
    } catch {
      finish({ ok: false, message: "Unable to decode chart image" });
    }
  });
}

interface TemporaryOrgChartStateOptions<T> {
  currentExpandedNodes: ReadonlySet<string>;
  allNodeIds: readonly string[];
  currentZoom: number;
  currentPan: { x: number; y: number };
  setExpandedNodes: (value: Set<string>) => void;
  setZoom: (value: number) => void;
  setPan: (value: { x: number; y: number }) => void;
  action: () => Promise<T>;
  waitForRender?: () => Promise<void>;
  isCurrent?: () => boolean;
}

export async function withTemporaryOrgChartExportState<T>({
  currentExpandedNodes,
  allNodeIds,
  currentZoom,
  currentPan,
  setExpandedNodes,
  setZoom,
  setPan,
  action,
  waitForRender = () =>
    new Promise((resolve) => globalThis.setTimeout(resolve, ORG_CHART_RENDER_SETTLE_MS)),
  isCurrent = () => true,
}: TemporaryOrgChartStateOptions<T>): Promise<T> {
  const previousExpandedNodes = new Set(currentExpandedNodes);
  const previousPan = { ...currentPan };

  setExpandedNodes(new Set(allNodeIds));
  setZoom(1);
  setPan({ x: 0, y: 0 });

  try {
    await waitForRender();
    if (!isCurrent()) throw new Error("Chart export was superseded");
    const result = await action();
    if (!isCurrent()) throw new Error("Chart export was superseded");
    return result;
  } finally {
    // A target change owns the new chart state. Never restore interaction state
    // captured from the previous target over its full reset.
    if (isCurrent()) {
      setExpandedNodes(previousExpandedNodes);
      setZoom(currentZoom);
      setPan(previousPan);
    }
  }
}
