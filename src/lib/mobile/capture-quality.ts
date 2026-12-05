/**
 * MedicFlow Go — portão de qualidade da foto da guia, ANTES do envio ao OCR.
 *
 * Lógica pura sobre a luminância da imagem (0–255, 1 byte por pixel), para
 * rodar no navegador (canvas) e em teste sem DOM. Cada foto ruim que chega ao
 * OCR vira campo perdido ou lido errado — e campo errado vira glosa. Aqui a
 * foto é barrada (problema crítico) ou sinalizada (atenção) com a causa e o
 * que fazer, em linguagem de quem está com o celular na mão.
 *
 * Os limiares são heurísticos, calibrados para documento impresso fotografado
 * e analisado reduzido a ~1000 px no lado maior. Nada aqui garante leitura
 * correta: o OCR e a auditoria continuam valendo; isto só evita desperdiçar
 * uma leitura com uma foto que já se sabe ruim.
 */

export type CaptureQualityIssueCode =
  | "resolution_low"
  | "too_dark"
  | "too_bright"
  | "low_contrast"
  | "glare"
  | "blurry"
  | "slightly_blurry";

export type CaptureQualityIssue = {
  code: CaptureQualityIssueCode;
  severity: "critical" | "warning";
  title: string;
  advice: string;
};

export type CaptureQualityMetrics = {
  /** Dimensões da imagem ORIGINAL (antes da redução para análise). */
  originalWidth: number;
  originalHeight: number;
  /** Brilho médio 0–255. */
  brightness: number;
  /** Desvio-padrão da luminância (contraste global). */
  contrast: number;
  /** Fração 0–1 de pixels estourados (≥ 250) — reflexo de flash/luz. */
  glareRatio: number;
  /** Variância do Laplaciano — nitidez (maior = mais nítida). */
  sharpness: number;
};

export type CaptureQualityVerdict = "good" | "acceptable" | "rejected";

export type CaptureQualityReport = {
  verdict: CaptureQualityVerdict;
  /** 0–100, só para leitura humana (não decide nada sozinho). */
  score: number;
  metrics: CaptureQualityMetrics;
  issues: CaptureQualityIssue[];
};

export const CAPTURE_QUALITY_THRESHOLDS = {
  /** Lado maior mínimo da foto original (px). Abaixo disso o texto miúdo da guia some. */
  minLongEdge: 1200,
  /** Lado menor mínimo da foto original (px). */
  minShortEdge: 800,
  darkBrightness: 70,
  brightBrightness: 228,
  lowContrast: 32,
  /** Fração de pixels estourados a partir da qual há reflexo cobrindo texto. */
  glareRatio: 0.04,
  /** Nitidez abaixo disso = desfocada/tremida (barra). */
  blurCritical: 45,
  /** Nitidez abaixo disso = um pouco suave (avisa). */
  blurWarning: 110,
} as const;

/** Lado maior usado na análise (a imagem é reduzida antes, por desempenho). */
export const CAPTURE_QUALITY_ANALYSIS_EDGE = 1000;

export type LuminanceImage = {
  width: number;
  height: number;
  /** width*height bytes, linha a linha. */
  data: Uint8Array | Uint8ClampedArray;
};

/** Converte RGBA (ImageData.data) em luminância (Rec. 601). */
export function rgbaToLuminance(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
): LuminanceImage {
  const out = new Uint8Array(width * height);
  for (let i = 0, p = 0; p < out.length; i += 4, p += 1) {
    out[p] = (rgba[i] * 299 + rgba[i + 1] * 587 + rgba[i + 2] * 114) / 1000;
  }
  return { width, height, data: out };
}

export function measureLuminance(img: LuminanceImage): {
  brightness: number;
  contrast: number;
  glareRatio: number;
  sharpness: number;
} {
  const { width, height, data } = img;
  const n = width * height;
  if (n === 0) return { brightness: 0, contrast: 0, glareRatio: 0, sharpness: 0 };

  let sum = 0;
  let sumSq = 0;
  let saturated = 0;
  for (let i = 0; i < n; i += 1) {
    const v = data[i];
    sum += v;
    sumSq += v * v;
    if (v >= 250) saturated += 1;
  }
  const brightness = sum / n;
  const contrast = Math.sqrt(Math.max(0, sumSq / n - brightness * brightness));

  // Laplaciano 4-vizinhos; variância da resposta = nitidez.
  let lapSum = 0;
  let lapSumSq = 0;
  let lapCount = 0;
  for (let y = 1; y < height - 1; y += 1) {
    const row = y * width;
    for (let x = 1; x < width - 1; x += 1) {
      const i = row + x;
      const lap = data[i - width] + data[i + width] + data[i - 1] + data[i + 1] - 4 * data[i];
      lapSum += lap;
      lapSumSq += lap * lap;
      lapCount += 1;
    }
  }
  const lapMean = lapCount ? lapSum / lapCount : 0;
  const sharpness = lapCount ? lapSumSq / lapCount - lapMean * lapMean : 0;

  return { brightness, contrast, glareRatio: saturated / n, sharpness };
}

export function evaluateCaptureQuality(
  metrics: CaptureQualityMetrics,
  thresholds = CAPTURE_QUALITY_THRESHOLDS,
): CaptureQualityReport {
  const issues: CaptureQualityIssue[] = [];
  const longEdge = Math.max(metrics.originalWidth, metrics.originalHeight);
  const shortEdge = Math.min(metrics.originalWidth, metrics.originalHeight);

  if (longEdge < thresholds.minLongEdge || shortEdge < thresholds.minShortEdge) {
    issues.push({
      code: "resolution_low",
      severity: "critical",
      title: `Resolução baixa (${metrics.originalWidth}×${metrics.originalHeight})`,
      advice:
        "Use a câmera traseira na resolução máxima, sem zoom digital, e não envie captura de tela ou foto recebida por mensagem (elas chegam comprimidas).",
    });
  }

  if (metrics.brightness < thresholds.darkBrightness) {
    issues.push({
      code: "too_dark",
      severity: "critical",
      title: "Foto escura",
      advice:
        "Vá para um lugar mais claro ou acenda a luz. Evite fazer sombra com o celular sobre a guia.",
    });
  } else if (metrics.brightness > thresholds.brightBrightness) {
    issues.push({
      code: "too_bright",
      severity: "warning",
      title: "Foto clara demais",
      advice:
        "Diminua a luz direta sobre a guia ou toque na tela sobre o papel para a câmera ajustar a exposição.",
    });
  }

  if (metrics.contrast < thresholds.lowContrast) {
    issues.push({
      code: "low_contrast",
      severity: "warning",
      title: "Pouco contraste entre texto e papel",
      advice: "Coloque a guia sobre uma superfície escura e lisa e garanta luz uniforme.",
    });
  }

  if (metrics.glareRatio > thresholds.glareRatio) {
    issues.push({
      code: "glare",
      severity: "warning",
      title: "Reflexo de luz sobre a guia",
      advice: "Desligue o flash e incline levemente o celular para o brilho sair de cima do texto.",
    });
  }

  if (metrics.sharpness < thresholds.blurCritical) {
    issues.push({
      code: "blurry",
      severity: "critical",
      title: "Foto desfocada ou tremida",
      advice:
        "Apoie os cotovelos, toque na guia na tela para focar e espere a imagem firmar antes de fotografar.",
    });
  } else if (metrics.sharpness < thresholds.blurWarning) {
    issues.push({
      code: "slightly_blurry",
      severity: "warning",
      title: "Nitidez abaixo do ideal",
      advice:
        "Se os números pequenos (carteirinha, TUSS, CID) não estiverem legíveis na prévia, fotografe de novo.",
    });
  }

  const critical = issues.some((i) => i.severity === "critical");
  const verdict: CaptureQualityVerdict = critical
    ? "rejected"
    : issues.length > 0
      ? "acceptable"
      : "good";

  // Nota coerente com o veredito: foto barrada nunca aparece com nota alta.
  const raw = qualityScore(metrics, thresholds);
  const score = critical ? Math.min(raw, 40) : raw;
  return { verdict, score, metrics, issues };
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function qualityScore(m: CaptureQualityMetrics, t = CAPTURE_QUALITY_THRESHOLDS): number {
  const longEdge = Math.max(m.originalWidth, m.originalHeight);
  const resolution = clamp01(longEdge / (t.minLongEdge * 2));
  const sharp = clamp01(m.sharpness / (t.blurWarning * 2));
  const light =
    m.brightness < t.darkBrightness
      ? clamp01(m.brightness / t.darkBrightness) * 0.6
      : m.brightness > t.brightBrightness
        ? 0.7
        : 1;
  const contrast = clamp01(m.contrast / (t.lowContrast * 2));
  const glare = 1 - clamp01(m.glareRatio / (t.glareRatio * 3));
  const score = sharp * 0.35 + resolution * 0.2 + light * 0.2 + contrast * 0.15 + glare * 0.1;
  return Math.round(score * 100);
}
