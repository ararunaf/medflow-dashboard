/**
 * Ponte navegador → portão de qualidade: decodifica a foto, reduz para análise
 * e mede luminância/nitidez. Roda 100% no aparelho (nada é enviado aqui).
 */
import {
  CAPTURE_QUALITY_ANALYSIS_EDGE,
  evaluateCaptureQuality,
  measureLuminance,
  rgbaToLuminance,
  type CaptureQualityReport,
} from "@/lib/mobile/capture-quality";

type Drawable = ImageBitmap | HTMLVideoElement | HTMLCanvasElement | HTMLImageElement;

function sourceSize(src: Drawable): { width: number; height: number } {
  if (src instanceof HTMLVideoElement) return { width: src.videoWidth, height: src.videoHeight };
  if (src instanceof HTMLImageElement)
    return { width: src.naturalWidth, height: src.naturalHeight };
  return { width: src.width, height: src.height };
}

/** Mede um quadro qualquer (foto decodificada ou frame do vídeo). */
export function measureDrawable(src: Drawable, analysisEdge = CAPTURE_QUALITY_ANALYSIS_EDGE) {
  const { width, height } = sourceSize(src);
  const scale = Math.min(1, analysisEdge / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Este navegador não permite analisar a imagem.");
  ctx.drawImage(src, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);
  return { width, height, ...measureLuminance(rgbaToLuminance(data, w, h)) };
}

/** Avalia uma foto (arquivo de imagem já normalizado: JPEG/PNG/WebP, em pé). */
export async function analyzePhotoFile(file: File): Promise<CaptureQualityReport> {
  const bitmap = await createImageBitmap(file);
  try {
    const m = measureDrawable(bitmap);
    return evaluateCaptureQuality({
      originalWidth: m.width,
      originalHeight: m.height,
      brightness: m.brightness,
      contrast: m.contrast,
      glareRatio: m.glareRatio,
      sharpness: m.sharpness,
    });
  } finally {
    bitmap.close();
  }
}
