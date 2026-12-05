/**
 * MedicFlow Go — Fotografar guia.
 *
 * orientação → câmera (guiada ao vivo ou nativa) → conferência de qualidade
 * (barra foto ruim, pede confirmação de que a guia está inteira) → envio pelo
 * mesmo pipeline da Captura Inteligente → acompanhamento da leitura.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ChevronRight,
  Circle,
  ImageUp,
  Loader2,
  RotateCcw,
  ScanLine,
  XCircle,
} from "lucide-react";
import type { CaptureQualityReport } from "@/lib/mobile/capture-quality";
import { describeError } from "@/lib/queries/result";
import { useCaptureSession } from "@/modules/capture/hooks/useCaptureSession";
import { useCaptureUpload } from "@/modules/capture/hooks/useCaptureUpload";
import { normalizeCaptureFile } from "@/modules/capture/utils/image-normalize";
import type { CapturePhase } from "@/modules/capture/types";
import { GoGuidedCamera } from "../components/GoGuidedCamera";
import { GoCard, GoError } from "../components/GoUi";
import { GO_CAPTURES_KEY } from "../hooks/useGoData";
import { analyzePhotoFile } from "../utils/analyze-photo";

type Step = "intro" | "camera" | "checking" | "review" | "sending" | "tracking";

type Prepared = {
  file: File;
  previewUrl: string;
  report: CaptureQualityReport | null;
  note?: string;
  isPdf: boolean;
};

export function GoCapturePage() {
  const queryClient = useQueryClient();
  const [step, setStep] = useState<Step>("intro");
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cameraNotice, setCameraNotice] = useState<string | null>(null);
  const [confirmedWhole, setConfirmedWhole] = useState(false);
  const [overrideQuality, setOverrideQuality] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const nativeInput = useRef<HTMLInputElement | null>(null);
  const galleryInput = useRef<HTMLInputElement | null>(null);

  const upload = useCaptureUpload({
    onSessionCreated: setSessionId,
    onError: (m) => (m ? setError(m) : undefined),
  });
  const { cleanup } = upload;
  useEffect(() => () => cleanup(), [cleanup]);

  useEffect(
    () => () => {
      if (prepared) URL.revokeObjectURL(prepared.previewUrl);
    },
    [prepared],
  );

  const reset = useCallback(() => {
    setPrepared(null);
    setError(null);
    setConfirmedWhole(false);
    setOverrideQuality(false);
    setSessionId(null);
    setStep("intro");
  }, []);

  const handleFile = useCallback(async (original: File | undefined) => {
    if (!original) return;
    setError(null);
    setConfirmedWhole(false);
    setOverrideQuality(false);
    setStep("checking");
    try {
      const isPdf = original.type === "application/pdf" || /\.pdf$/i.test(original.name);
      // HEIC do iPhone, rotação EXIF e limite de 4 MB do OCR — mesmo tratamento da Captura.
      const normalized = isPdf
        ? { file: original, note: undefined }
        : await normalizeCaptureFile(original);
      const report = isPdf ? null : await analyzePhotoFile(normalized.file);
      setPrepared({
        file: normalized.file,
        previewUrl: URL.createObjectURL(normalized.file),
        report,
        note: normalized.note,
        isPdf,
      });
      setStep("review");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setStep("intro");
    }
  }, []);

  const send = useCallback(async () => {
    if (!prepared) return;
    setStep("sending");
    setError(null);
    try {
      const result = await upload.processFile(prepared.file, "mobile_camera");
      setSessionId(result.sessionId);
      setStep("tracking");
      void queryClient.invalidateQueries({ queryKey: GO_CAPTURES_KEY });
    } catch (err) {
      setError(describeError(err).message);
      setStep("review");
    }
  }, [prepared, upload, queryClient]);

  const hiddenInputs = (
    <>
      <input
        ref={nativeInput}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          void handleFile(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <input
        ref={galleryInput}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf,.heic,.heif,.pdf"
        className="hidden"
        onChange={(e) => {
          void handleFile(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
    </>
  );

  if (step === "camera") {
    return (
      <GoGuidedCamera
        onCapture={(file) => void handleFile(file)}
        onCancel={() => setStep("intro")}
        onUnavailable={(reason) => {
          setCameraNotice(reason);
          setStep("intro");
        }}
      />
    );
  }

  return (
    <div className="space-y-4">
      {hiddenInputs}
      <h1 className="text-lg font-semibold">Fotografar guia</h1>
      {error ? <GoError message={error} /> : null}

      {step === "intro" ? (
        <>
          <GoCard>
            <h2 className="text-sm font-semibold">Antes de fotografar</h2>
            <ul className="mt-2 space-y-1.5 text-sm text-muted-foreground">
              <Tip>Guia sobre uma mesa escura e lisa, sem dobras</Tip>
              <Tip>Luz do ambiente, sem flash e sem sombra do celular</Tip>
              <Tip>Celular paralelo ao papel, com a guia inteira (as 4 bordas) na tela</Tip>
              <Tip>Uma guia por foto — frente com os dados preenchidos e assinaturas</Tip>
            </ul>
          </GoCard>
          {cameraNotice ? (
            <p className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300">
              {cameraNotice}
            </p>
          ) : null}
          <button
            type="button"
            onClick={() => {
              setCameraNotice(null);
              setStep("camera");
            }}
            className="flex w-full items-center gap-3 rounded-2xl bg-primary p-4 text-left text-primary-foreground shadow-md"
          >
            <ScanLine className="h-6 w-6" aria-hidden />
            <span className="flex-1">
              <span className="block font-semibold">Câmera guiada</span>
              <span className="block text-xs opacity-80">
                Moldura + aviso de luz, firmeza e foco
              </span>
            </span>
            <ChevronRight className="h-5 w-5" aria-hidden />
          </button>
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => nativeInput.current?.click()}
              className="flex flex-col items-center gap-1 rounded-2xl border border-border bg-card p-4 text-sm font-medium"
            >
              <Camera className="h-5 w-5" aria-hidden />
              Câmera do celular
            </button>
            <button
              type="button"
              onClick={() => galleryInput.current?.click()}
              className="flex flex-col items-center gap-1 rounded-2xl border border-border bg-card p-4 text-sm font-medium"
            >
              <ImageUp className="h-5 w-5" aria-hidden />
              Galeria ou PDF
            </button>
          </div>
        </>
      ) : null}

      {step === "checking" ? (
        <GoCard className="flex items-center gap-3 text-sm">
          <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
          Conferindo a qualidade da foto…
        </GoCard>
      ) : null}

      {(step === "review" || step === "sending") && prepared ? (
        <ReviewStep
          prepared={prepared}
          confirmedWhole={confirmedWhole}
          setConfirmedWhole={setConfirmedWhole}
          overrideQuality={overrideQuality}
          setOverrideQuality={setOverrideQuality}
          sending={step === "sending"}
          onRetake={reset}
          onSend={() => void send()}
        />
      ) : null}

      {step === "tracking" && sessionId ? (
        <TrackingStep sessionId={sessionId} onAnother={reset} />
      ) : null}
    </div>
  );
}

function Tip({ children }: { children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-2">
      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden />
      <span>{children}</span>
    </li>
  );
}

const CHECKS: Array<{
  label: string;
  codes: string[];
}> = [
  { label: "Resolução", codes: ["resolution_low"] },
  { label: "Nitidez / foco", codes: ["blurry", "slightly_blurry"] },
  { label: "Iluminação", codes: ["too_dark", "too_bright"] },
  { label: "Contraste", codes: ["low_contrast"] },
  { label: "Reflexo", codes: ["glare"] },
];

function ReviewStep({
  prepared,
  confirmedWhole,
  setConfirmedWhole,
  overrideQuality,
  setOverrideQuality,
  sending,
  onRetake,
  onSend,
}: {
  prepared: Prepared;
  confirmedWhole: boolean;
  setConfirmedWhole: (v: boolean) => void;
  overrideQuality: boolean;
  setOverrideQuality: (v: boolean) => void;
  sending: boolean;
  onRetake: () => void;
  onSend: () => void;
}) {
  const report = prepared.report;
  const rejected = report?.verdict === "rejected";
  const canSend = confirmedWhole && (!rejected || overrideQuality) && !sending;

  return (
    <>
      <GoCard className="p-2">
        {prepared.isPdf ? (
          <p className="p-4 text-center text-sm text-muted-foreground">
            PDF selecionado: {prepared.file.name}
          </p>
        ) : (
          <img
            src={prepared.previewUrl}
            alt="Foto da guia"
            className="max-h-[50vh] w-full rounded-xl object-contain"
          />
        )}
      </GoCard>

      {report ? (
        <GoCard
          className={
            report.verdict === "rejected"
              ? "border-destructive/50"
              : report.verdict === "acceptable"
                ? "border-amber-500/50"
                : "border-emerald-500/50"
          }
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">
              {report.verdict === "good"
                ? "Foto boa para leitura"
                : report.verdict === "acceptable"
                  ? "Foto aceitável, com ressalvas"
                  : "Foto inadequada para leitura"}
            </h2>
            <span className="text-xs text-muted-foreground tabular-nums">
              qualidade {report.score}/100
            </span>
          </div>
          <ul className="mt-3 space-y-1.5 text-sm">
            {CHECKS.map((c) => {
              const issue = report.issues.find((i) => c.codes.includes(i.code));
              const Icon = !issue
                ? CheckCircle2
                : issue.severity === "critical"
                  ? XCircle
                  : AlertTriangle;
              const color = !issue
                ? "text-emerald-600"
                : issue.severity === "critical"
                  ? "text-destructive"
                  : "text-amber-600";
              return (
                <li key={c.label} className="flex items-start gap-2">
                  <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${color}`} aria-hidden />
                  <span className="flex-1">
                    <span className="font-medium">{c.label}</span>
                    {issue ? (
                      <span className="block text-xs text-muted-foreground">
                        {issue.title}. {issue.advice}
                      </span>
                    ) : null}
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="mt-3 text-[11px] text-muted-foreground">
            {report.metrics.originalWidth}×{report.metrics.originalHeight} px
            {prepared.note ? ` · ${prepared.note}` : ""}
          </p>
        </GoCard>
      ) : (
        <GoCard>
          <p className="text-xs text-muted-foreground">
            PDF: a conferência automática de foto não se aplica. Confira se o arquivo é a guia
            completa e legível.
          </p>
        </GoCard>
      )}

      <GoCard className="space-y-3">
        <label className="flex items-start gap-3 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 h-5 w-5 shrink-0"
            checked={confirmedWhole}
            onChange={(e) => setConfirmedWhole(e.target.checked)}
          />
          <span>
            Conferi na imagem: a guia aparece <strong>inteira</strong> (sem bordas cortadas) e os
            números (carteirinha, TUSS, CID, datas) estão <strong>legíveis</strong>.
          </span>
        </label>
        {rejected ? (
          <label className="flex items-start gap-3 text-sm text-destructive">
            <input
              type="checkbox"
              className="mt-0.5 h-5 w-5 shrink-0"
              checked={overrideQuality}
              onChange={(e) => setOverrideQuality(e.target.checked)}
            />
            <span>
              Enviar mesmo assim — sei que a leitura pode falhar e os campos deverão ser conferidos
              um a um.
            </span>
          </label>
        ) : null}
      </GoCard>

      <div className="grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={onRetake}
          disabled={sending}
          className="flex items-center justify-center gap-2 rounded-xl border border-border bg-background py-3 text-sm font-semibold"
        >
          <RotateCcw className="h-4 w-4" aria-hidden />
          Fotografar de novo
        </button>
        <button
          type="button"
          onClick={onSend}
          disabled={!canSend}
          className="flex items-center justify-center gap-2 rounded-xl bg-primary py-3 text-sm font-semibold text-primary-foreground disabled:opacity-40"
        >
          {sending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
          {sending ? "Enviando…" : "Enviar para leitura"}
        </button>
      </div>
    </>
  );
}

const DONE_AFTER: Record<string, CapturePhase[]> = {
  ocr: ["ocr_completed", "parser_completed", "auditing", "completed"],
  parser: ["parser_completed", "auditing", "completed"],
  audit: ["auditing", "completed"],
};

function TrackingStep({ sessionId, onAnother }: { sessionId: string; onAnother: () => void }) {
  const { view } = useCaptureSession(sessionId);
  const phase = view.phase;
  const failed = phase === "failed";
  const done = (k: keyof typeof DONE_AFTER) => DONE_AFTER[k]!.includes(phase);
  const steps = [
    { label: "Foto recebida com segurança", done: true },
    { label: "Leitura do texto (OCR)", done: done("ocr") },
    { label: "Preenchimento da guia digital", done: done("parser") },
    { label: "Auditoria de glosa", done: done("audit") },
  ];
  const current = steps.findIndex((s) => !s.done);

  return (
    <>
      <GoCard>
        <h2 className="text-sm font-semibold">
          {failed
            ? "A leitura falhou"
            : current === -1
              ? "Guia lida e auditada"
              : "Processando a guia…"}
        </h2>
        <ol className="mt-3 space-y-2 text-sm">
          {steps.map((s, i) => (
            <li key={s.label} className="flex items-center gap-2">
              {s.done ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden />
              ) : i === current && !failed ? (
                <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden />
              ) : failed && i === current ? (
                <XCircle className="h-4 w-4 text-destructive" aria-hidden />
              ) : (
                <Circle className="h-4 w-4 text-muted-foreground" aria-hidden />
              )}
              <span className={s.done ? "" : "text-muted-foreground"}>{s.label}</span>
            </li>
          ))}
        </ol>
        {current !== -1 && !failed ? (
          <p className="mt-3 text-[11px] text-muted-foreground">
            A leitura roda no servidor e pode levar alguns minutos. Você pode sair desta tela: a
            guia continua sendo processada e aparece em Guias.
          </p>
        ) : null}
        {failed && view.error ? (
          <p className="mt-2 text-xs text-destructive">{view.error}</p>
        ) : null}
      </GoCard>
      <div className="grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={onAnother}
          className="rounded-xl border border-border bg-background py-3 text-sm font-semibold"
        >
          Fotografar outra
        </button>
        <Link
          to="/m/guia/$sessionId"
          params={{ sessionId }}
          className="flex items-center justify-center rounded-xl bg-primary py-3 text-sm font-semibold text-primary-foreground"
        >
          Abrir guia
        </Link>
      </div>
    </>
  );
}
