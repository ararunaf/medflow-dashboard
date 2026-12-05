/**
 * Câmera guiada do MedicFlow Go.
 *
 * Vídeo ao vivo da câmera traseira com moldura no formato da guia (A4) e três
 * indicadores em tempo real — luz, firmeza (celular parado) e foco — medidos
 * no próprio aparelho. O disparo fica liberado sempre (a pessoa manda), mas o
 * botão só fica verde quando os três estão bons. A foto capturada ainda passa
 * pelo portão de qualidade completo antes de ir para o OCR.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, X } from "lucide-react";
import { measureLuminance, rgbaToLuminance } from "@/lib/mobile/capture-quality";

type Live = { light: "ok" | "dark" | "bright"; steady: boolean; focus: boolean };

const LIVE_EDGE = 360;
const SAMPLE_MS = 350;

export function GoGuidedCamera({
  onCapture,
  onCancel,
  onUnavailable,
}: {
  onCapture: (file: File) => void;
  onCancel: () => void;
  /** Câmera ao vivo indisponível (permissão negada, navegador antigo): cair para a câmera nativa. */
  onUnavailable: (reason: string) => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const prevRef = useRef<Uint8Array | null>(null);
  const sharpHistory = useRef<number[]>([]);
  const [ready, setReady] = useState(false);
  const [live, setLive] = useState<Live | null>(null);
  const [shooting, setShooting] = useState(false);
  const [landscape, setLandscape] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        onUnavailable("Este navegador não oferece câmera ao vivo.");
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 3840 },
            height: { ideal: 2160 },
          },
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play().catch(() => undefined);
          setReady(true);
        }
      } catch (err) {
        const name = err instanceof DOMException ? err.name : "";
        onUnavailable(
          name === "NotAllowedError"
            ? "O acesso à câmera foi negado. Libere a câmera para este site nas configurações do navegador, ou use a câmera do celular."
            : "Não foi possível abrir a câmera ao vivo.",
        );
      }
    }
    void start();
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, [onUnavailable]);

  // Amostragem ao vivo: luz, movimento entre quadros e foco relativo.
  useEffect(() => {
    if (!ready) return;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const timer = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || !ctx || video.videoWidth === 0) return;
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      setLandscape(vw > vh);
      const scale = LIVE_EDGE / Math.max(vw, vh);
      const w = Math.round(vw * scale);
      const h = Math.round(vh * scale);
      canvas.width = w;
      canvas.height = h;
      ctx.drawImage(video, 0, 0, w, h);
      const lum = rgbaToLuminance(ctx.getImageData(0, 0, w, h).data, w, h);
      const m = measureLuminance(lum);

      let diff = 255;
      const prev = prevRef.current;
      if (prev && prev.length === lum.data.length) {
        let s = 0;
        for (let i = 0; i < prev.length; i += 4) s += Math.abs(prev[i]! - lum.data[i]!);
        diff = s / (prev.length / 4);
      }
      prevRef.current = Uint8Array.from(lum.data);

      const hist = sharpHistory.current;
      hist.push(m.sharpness);
      if (hist.length > 12) hist.shift();
      const best = Math.max(...hist);

      setLive({
        light: m.brightness < 75 ? "dark" : m.brightness > 225 ? "bright" : "ok",
        steady: diff < 5,
        // Foco relativo: perto do melhor foco visto nos últimos ~4 s (o absoluto depende da cena).
        focus: hist.length >= 3 && m.sharpness >= best * 0.75 && m.sharpness > 60,
      });
    }, SAMPLE_MS);
    return () => window.clearInterval(timer);
  }, [ready]);

  const shoot = useCallback(async () => {
    const video = videoRef.current;
    const track = streamRef.current?.getVideoTracks()[0];
    if (!video || !track) return;
    setShooting(true);
    try {
      let blob: Blob | null = null;
      // Chrome/Android: foto em resolução total do sensor, com foco/exposição de foto.
      const ImageCaptureCtor = (
        window as unknown as {
          ImageCapture?: new (t: MediaStreamTrack) => { takePhoto: () => Promise<Blob> };
        }
      ).ImageCapture;
      if (ImageCaptureCtor) {
        try {
          blob = await new ImageCaptureCtor(track).takePhoto();
        } catch {
          blob = null;
        }
      }
      if (!blob) {
        const canvas = document.createElement("canvas");
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        canvas.getContext("2d")?.drawImage(video, 0, 0);
        blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, "image/jpeg", 0.92),
        );
      }
      if (!blob) throw new Error("Falha ao capturar a imagem.");
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      onCapture(new File([blob], `guia-${stamp}.jpg`, { type: blob.type || "image/jpeg" }));
    } finally {
      setShooting(false);
    }
  }, [onCapture]);

  const allGood = live?.light === "ok" && live.steady && live.focus;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black text-white">
      <div className="relative flex-1 overflow-hidden">
        <video ref={videoRef} playsInline muted className="h-full w-full object-cover" />
        {/* Moldura A4 — em pé (consulta) ou deitada se o vídeo estiver deitado. */}
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-5">
          <div
            className={`relative w-full border-2 ${allGood ? "border-emerald-400" : "border-white/80"} rounded-lg shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]`}
            style={{ aspectRatio: landscape ? "1.414 / 1" : "1 / 1.414", maxHeight: "100%" }}
          >
            <span className="absolute -top-7 left-0 right-0 text-center text-xs font-medium">
              Encaixe a guia inteira na moldura
            </span>
          </div>
        </div>
        {!ready ? (
          <div className="absolute inset-0 flex items-center justify-center">
            <Loader2 className="h-8 w-8 animate-spin" aria-label="Abrindo a câmera" />
          </div>
        ) : null}
        <button
          type="button"
          onClick={onCancel}
          className="absolute left-3 rounded-full bg-black/50 p-2"
          style={{ top: "calc(env(safe-area-inset-top) + 0.75rem)" }}
          aria-label="Fechar câmera"
        >
          <X className="h-6 w-6" />
        </button>
      </div>

      <div
        className="bg-black px-4 pt-3"
        style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 1rem)" }}
      >
        <div className="mb-3 flex justify-center gap-2 text-xs">
          <Indicator
            ok={live?.light === "ok"}
            label={
              live?.light === "dark" ? "Pouca luz" : live?.light === "bright" ? "Luz forte" : "Luz"
            }
          />
          <Indicator ok={!!live?.steady} label={live?.steady ? "Firme" : "Segure firme"} />
          <Indicator ok={!!live?.focus} label={live?.focus ? "Foco" : "Focando…"} />
        </div>
        <p className="mb-3 text-center text-[11px] text-white/70">
          Sem flash · guia sobre superfície escura e lisa · SP/SADT: gire o celular
        </p>
        <div className="flex items-center justify-center">
          <button
            type="button"
            disabled={!ready || shooting}
            onClick={() => void shoot()}
            className={`flex h-20 w-20 items-center justify-center rounded-full border-4 ${
              allGood ? "border-emerald-400 bg-emerald-400/20" : "border-white bg-white/10"
            } disabled:opacity-50`}
            aria-label="Fotografar"
          >
            {shooting ? (
              <Loader2 className="h-7 w-7 animate-spin" />
            ) : (
              <span
                className={`h-14 w-14 rounded-full ${allGood ? "bg-emerald-400" : "bg-white"}`}
              />
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

function Indicator({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium ${
        ok ? "bg-emerald-500/25 text-emerald-300" : "bg-white/15 text-white/80"
      }`}
    >
      <span className={`h-2 w-2 rounded-full ${ok ? "bg-emerald-400" : "bg-amber-300"}`} />
      {label}
    </span>
  );
}
