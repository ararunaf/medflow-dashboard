import type { ReactNode } from "react";
import { AlertTriangle, Loader2, RefreshCw } from "lucide-react";
import { GO_GUIDE_STAGE_LABELS, type GoGuideStage } from "@/lib/mobile/go-overview";
import type { ProcessingQueueId } from "@/lib/capture/processing";
import type { RiskLevel } from "@/lib/capture/risk/types/risk-assessment";

export function GoCard({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-2xl border border-border bg-card p-4 shadow-sm ${className}`}>
      {children}
    </section>
  );
}

export function GoSectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-2 mt-6 flex items-center justify-between gap-2 first:mt-0">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
        {children}
      </h2>
      {aside}
    </div>
  );
}

export function GoLoading({ label = "Carregando…" }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
      <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
      {label}
    </div>
  );
}

export function GoError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <GoCard className="border-destructive/40 bg-destructive/5">
      <p className="flex items-start gap-2 text-sm text-destructive">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <span>{message}</span>
      </p>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-2 text-xs font-medium"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden />
          Tentar de novo
        </button>
      ) : null}
    </GoCard>
  );
}

const STAGE_STYLES: Record<GoGuideStage, string> = {
  em_preparacao: "bg-muted text-muted-foreground",
  apta_envio: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  aguardando_xml: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  enviada: "bg-sky-500/15 text-sky-700 dark:text-sky-400",
  retorno_recebido: "bg-indigo-500/15 text-indigo-700 dark:text-indigo-400",
  glosada: "bg-destructive/15 text-destructive",
};

export function StageBadge({ stage }: { stage: GoGuideStage }) {
  return (
    <span
      className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${STAGE_STYLES[stage]}`}
    >
      {GO_GUIDE_STAGE_LABELS[stage]}
    </span>
  );
}

/** Etapa da guia fotografada, em linguagem de quem usa. */
export const CAPTURE_QUEUE_LABELS: Record<ProcessingQueueId, string> = {
  ocr_pendente: "Lendo a imagem",
  parser: "Identificando os campos",
  auditoria: "Auditando",
  correcao: "Com correções sugeridas",
  aguardando_revisao: "Aguardando sua revisão",
  aprovadas: "Aprovada",
  reprovadas: "Reprovada",
};

const QUEUE_STYLES: Record<ProcessingQueueId, string> = {
  ocr_pendente: "bg-sky-500/15 text-sky-700 dark:text-sky-400",
  parser: "bg-sky-500/15 text-sky-700 dark:text-sky-400",
  auditoria: "bg-sky-500/15 text-sky-700 dark:text-sky-400",
  correcao: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  aguardando_revisao: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  aprovadas: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  reprovadas: "bg-destructive/15 text-destructive",
};

export function QueueBadge({ queue }: { queue: ProcessingQueueId }) {
  return (
    <span
      className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${QUEUE_STYLES[queue]}`}
    >
      {CAPTURE_QUEUE_LABELS[queue]}
    </span>
  );
}

const RISK_STYLES: Record<RiskLevel, string> = {
  Baixo: "text-emerald-700 dark:text-emerald-400",
  Médio: "text-amber-700 dark:text-amber-400",
  Alto: "text-orange-700 dark:text-orange-400",
  Crítico: "text-destructive",
};

export function RiskText({ level }: { level: RiskLevel | null }) {
  if (!level) return null;
  return (
    <span className={`text-[11px] font-semibold ${RISK_STYLES[level] ?? ""}`}>
      Risco de glosa {level.toLowerCase()}
    </span>
  );
}
