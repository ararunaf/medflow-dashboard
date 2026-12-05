/**
 * MedicFlow Go — Guias: uma lista só para as guias fotografadas (pipeline de
 * captura) e as guias de faturamento (valores), ligadas pela sessão de captura.
 */
import { useMemo } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronRight, FileText } from "lucide-react";
import type { ProcessingGuideItem } from "@/lib/capture/processing";
import type { GoGuideSummary } from "@/lib/mobile/go-overview";
import { useGoCaptures, useGoOverview } from "../hooks/useGoData";
import { GoCard, GoError, GoLoading, QueueBadge, RiskText, StageBadge } from "../components/GoUi";
import { ConformitySeal } from "../components/GoConformity";
import { formatBRL, formatDate, formatDateTime, guideTypeLabel } from "../utils/format";

export const GO_GUIDE_FILTERS = [
  "todas",
  "ok",
  "conferir",
  "analise",
  "pendencias",
  "aprovadas",
  "aptas",
  "enviadas",
  "glosadas",
] as const;
export type GoGuideFilter = (typeof GO_GUIDE_FILTERS)[number];

const FILTER_LABELS: Record<GoGuideFilter, string> = {
  todas: "Todas",
  ok: "Selo OK",
  conferir: "Sem selo OK",
  analise: "Em leitura",
  pendencias: "Pendências",
  aprovadas: "Aprovadas s/ faturar",
  aptas: "Aptas p/ envio",
  enviadas: "Enviadas",
  glosadas: "Glosadas",
};

type Row = {
  key: string;
  sortAt: string;
  capture: ProcessingGuideItem | null;
  billing: GoGuideSummary | null;
};

function matches(row: Row, filter: GoGuideFilter): boolean {
  const q = row.capture?.queue;
  const stage = row.billing?.stage;
  switch (filter) {
    case "todas":
      return true;
    case "ok":
      return row.capture?.conformity === "ok";
    case "conferir":
      return (
        row.capture?.conformity != null &&
        row.capture.conformity !== "ok" &&
        row.capture.conformity !== "em_analise"
      );
    case "analise":
      return q === "ocr_pendente" || q === "parser" || q === "auditoria";
    case "pendencias":
      return !row.billing && (q === "correcao" || q === "aguardando_revisao" || q === "reprovadas");
    case "aprovadas":
      return q === "aprovadas" && !row.billing;
    case "aptas":
      return stage === "apta_envio";
    case "enviadas":
      return stage === "aguardando_xml" || stage === "enviada" || stage === "retorno_recebido";
    case "glosadas":
      return stage === "glosada" || (row.billing?.deniedValue ?? 0) > 0;
  }
}

export function GoGuidesPage({ filter }: { filter: GoGuideFilter }) {
  const navigate = useNavigate();
  const captures = useGoCaptures();
  const overview = useGoOverview();

  const rows = useMemo<Row[]>(() => {
    const byCapture = new Map<string, GoGuideSummary>();
    const out: Row[] = [];
    for (const g of overview.data?.guides ?? []) {
      if (g.captureSessionId) byCapture.set(g.captureSessionId, g);
    }
    const seen = new Set<string>();
    for (const c of captures.data?.items ?? []) {
      const billing = byCapture.get(c.sessionId) ?? null;
      if (billing) seen.add(billing.id);
      out.push({ key: c.sessionId, sortAt: c.updatedAt, capture: c, billing });
    }
    for (const g of overview.data?.guides ?? []) {
      if (seen.has(g.id)) continue;
      out.push({ key: g.id, sortAt: g.attendanceDate, capture: null, billing: g });
    }
    return out.sort((a, b) => b.sortAt.localeCompare(a.sortAt));
  }, [captures.data, overview.data]);

  const counts = useMemo(() => {
    const c = {} as Record<GoGuideFilter, number>;
    for (const f of GO_GUIDE_FILTERS) c[f] = rows.filter((r) => matches(r, f)).length;
    return c;
  }, [rows]);

  const visible = rows.filter((r) => matches(r, filter));
  const totalValue = visible.reduce((s, r) => s + (r.billing?.totalValue ?? 0), 0);
  const loading = captures.isLoading || overview.isLoading;

  return (
    <div className="space-y-3">
      <div className="-mx-4 overflow-x-auto px-4 pb-1">
        <div className="flex w-max gap-2">
          {GO_GUIDE_FILTERS.map((f) => (
            <button
              key={f}
              type="button"
              onClick={() =>
                void navigate({ to: "/m/guias", search: { filtro: f }, replace: true })
              }
              className={`whitespace-nowrap rounded-full border px-3 py-1.5 text-xs font-medium ${
                f === filter
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-background text-foreground"
              }`}
            >
              {FILTER_LABELS[f]}
              {!loading ? <span className="ml-1 opacity-70">{counts[f]}</span> : null}
            </button>
          ))}
        </div>
      </div>

      {captures.error ? (
        <GoError
          message={(captures.error as Error).message}
          onRetry={() => void captures.refetch()}
        />
      ) : null}
      {overview.error ? (
        <GoError
          message={(overview.error as Error).message}
          onRetry={() => void overview.refetch()}
        />
      ) : null}
      {loading ? <GoLoading /> : null}

      {!loading && visible.length > 0 && totalValue > 0 ? (
        <p className="text-xs text-muted-foreground">
          {visible.length} guia(s) · valor faturável somado:{" "}
          <strong className="text-foreground">{formatBRL(totalValue)}</strong>
        </p>
      ) : null}

      {!loading && visible.length === 0 ? (
        <GoCard className="text-center text-sm text-muted-foreground">
          Nenhuma guia nesta lista.
          {filter === "todas" ? (
            <Link to="/m/capturar" className="mt-3 block font-semibold text-primary">
              Fotografar a primeira guia
            </Link>
          ) : null}
        </GoCard>
      ) : null}

      <ul className="space-y-2">
        {visible.map((row) => (
          <li key={row.key}>
            <GuideRow row={row} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function GuideRow({ row }: { row: Row }) {
  const { capture, billing } = row;
  const title = billing
    ? `${billing.patientLabel} · ${billing.providerName}`
    : (capture?.operatorName ?? capture?.filename ?? "Guia fotografada");
  const subtitle = billing
    ? `${guideTypeLabel(billing.guideType)} nº ${billing.guideNumber} · atendimento ${formatDate(billing.attendanceDate)}`
    : `${guideTypeLabel(capture?.guideType)} · enviada ${formatDateTime(capture?.createdAt)}`;

  const body = (
    <GoCard className="flex items-center gap-3 p-3 active:bg-accent">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-muted">
        <FileText className="h-5 w-5 text-muted-foreground" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold">{title}</p>
        <p className="truncate text-xs text-muted-foreground">{subtitle}</p>
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          {billing ? (
            <StageBadge stage={billing.stage} />
          ) : capture ? (
            <QueueBadge queue={capture.queue} />
          ) : null}
          {capture?.conformity ? <ConformitySeal verdict={capture.conformity} /> : null}
          {!billing && capture ? <RiskText level={capture.riskLevel} /> : null}
        </div>
      </div>
      <div className="text-right">
        {billing ? (
          <>
            <p className="text-sm font-bold tabular-nums">{formatBRL(billing.totalValue)}</p>
            {billing.deniedValue > 0 ? (
              <p className="text-[11px] tabular-nums text-destructive">
                − {formatBRL(billing.deniedValue)}
              </p>
            ) : null}
          </>
        ) : (
          <p className="max-w-[5.5rem] text-[10px] leading-tight text-muted-foreground">
            valor definido ao faturar
          </p>
        )}
      </div>
      {capture ? (
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      ) : null}
    </GoCard>
  );

  if (capture) {
    return (
      <Link to="/m/guia/$sessionId" params={{ sessionId: capture.sessionId }} className="block">
        {body}
      </Link>
    );
  }
  // Guia lançada direto no faturamento (sem foto): só consulta aqui.
  return body;
}
