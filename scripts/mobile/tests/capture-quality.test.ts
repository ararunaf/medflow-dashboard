/**
 * MedicFlow Go — portão de qualidade da foto: barra foto escura, pequena ou
 * tremida antes de gastar uma leitura OCR; aceita documento nítido e bem iluminado.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  evaluateCaptureQuality,
  measureLuminance,
  rgbaToLuminance,
  type LuminanceImage,
} from "../../../src/lib/mobile/capture-quality.ts";

/** "Documento": fundo claro com linhas de texto escuras e nítidas. */
function sharpDocument(w = 400, h = 300, paper = 225, ink = 30): LuminanceImage {
  const data = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const isText = y % 12 < 3 && x % 7 < 4;
      data[y * w + x] = isText ? ink : paper;
    }
  }
  return { width: w, height: h, data };
}

/** Desfoque de caixa repetido — simula foto tremida. */
function blur(img: LuminanceImage, passes = 4): LuminanceImage {
  let cur = Uint8Array.from(img.data);
  const { width: w, height: h } = img;
  for (let p = 0; p < passes; p += 1) {
    const next = Uint8Array.from(cur);
    const at = (x: number, y: number) =>
      cur[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        let s = 0;
        for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) s += at(x + dx, y + dy);
        next[y * w + x] = s / 25;
      }
    }
    cur = next;
  }
  return { width: w, height: h, data: cur };
}

const big = { originalWidth: 4032, originalHeight: 3024 };

describe("evaluateCaptureQuality", () => {
  it("documento nítido, claro e em alta resolução passa", () => {
    const m = measureLuminance(sharpDocument());
    const r = evaluateCaptureQuality({ ...big, ...m });
    assert.equal(r.verdict, "good", JSON.stringify(r.issues));
    assert.ok(r.score >= 70, `score ${r.score}`);
  });

  it("foto tremida é barrada", () => {
    const m = measureLuminance(blur(sharpDocument()));
    const r = evaluateCaptureQuality({ ...big, ...m });
    assert.equal(r.verdict, "rejected");
    assert.ok(r.issues.some((i) => i.code === "blurry"));
  });

  it("foto escura é barrada", () => {
    const m = measureLuminance(sharpDocument(400, 300, 50, 10));
    const r = evaluateCaptureQuality({ ...big, ...m });
    assert.ok(r.issues.some((i) => i.code === "too_dark" && i.severity === "critical"));
    assert.equal(r.verdict, "rejected");
  });

  it("imagem pequena (captura de tela/WhatsApp) é barrada", () => {
    const m = measureLuminance(sharpDocument());
    const r = evaluateCaptureQuality({ originalWidth: 800, originalHeight: 600, ...m });
    assert.ok(r.issues.some((i) => i.code === "resolution_low"));
    assert.equal(r.verdict, "rejected");
    assert.ok(r.score <= 40, `foto barrada com nota ${r.score}`);
  });

  it("reflexo estourado só avisa", () => {
    const img = sharpDocument();
    for (let i = 0; i < img.data.length * 0.1; i += 1) img.data[i] = 255;
    const r = evaluateCaptureQuality({ ...big, ...measureLuminance(img) });
    assert.ok(r.issues.some((i) => i.code === "glare" && i.severity === "warning"));
    assert.notEqual(r.verdict, "rejected");
  });
});

describe("rgbaToLuminance", () => {
  it("converte branco/preto/vermelho", () => {
    const lum = rgbaToLuminance(new Uint8Array([255, 255, 255, 255, 0, 0, 0, 255, 255, 0, 0, 255]), 3, 1);
    assert.deepEqual([...lum.data], [255, 0, 76]);
  });
});
