/**
 * MedicFlow Go — uma guia: guia digital preenchida pela foto, auditoria de
 * cada campo que pode gerar glosa, aprovação e envio para o faturamento.
 *
 * Tudo vem do mesmo workspace de revisão do painel completo (mesmos dados,
 * mesmo portão de aprovação, mesma ponte para o faturamento) — o celular é
 * outra tela para o mesmo processo, não um processo paralelo.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertOctagon,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  FileSearch,
  Info,
  Loader2,
  RefreshCw,
} from "lucide-react";
import type { AuditFinding } from "@/lib/capture/audit/types/audit-finding";
import type { FieldAuditOpinion } from "@/lib/capture/audit/types/field-audit-opinion";
import type { FindingEnrichment } from "@/lib/capture/contract/types/enriched-finding";
import {
  STRUCTURED_FIELD_GROUPS,
  STRUCTURED_GUIDE_GROUP_LABELS,
} from "@/lib/capture/parser/types/structured-guide";
import type { StructuredField, StructuredGuide } from "@/lib/capture/parser/types/structured-guide";
import { collectBlockingFindings } from "@/lib/capture/review/approval-gate";
import type { ReviewApprovalStatus } from "@/lib/capture/review";
import { CaptureBillingPanel } from "@/modules/capture/components/CaptureBillingPanel";
import { CaptureCorrectionPanel } from "@/modules/capture/components/CaptureCorrectionPanel";
import {
  CaptureImagePreview,
  type ImagePreviewHighlight,
} from "@/modules/capture/components/CaptureImagePreview";
import { ReviewApprovalPanel } from "@/modules/capture/components/ReviewApprovalPanel";
import { useReviewWorkspace } from "@/modules/capture/hooks/useReviewWorkspace";
import { GoCard, GoError, GoLoading, StageBadge } from "../components/GoUi";
import { ConformityBanner, ContractChecksPanel } from "../components/GoConformity";
import { can } from "@/lib/auth/rbac";
import { useRouteContext } from "@tanstack/react-router";
import { GO_CAPTURES_KEY, GO_OVERVIEW_KEY, useGoOverview } from "../hooks/useGoData";
import { formatBRL, guideTypeLabel } from "../utils/format";

type Tab = "guia" | "auditoria" | "contrato" | "aprovar" | "faturar";

const APPROVAL_LABELS: Record<ReviewApprovalStatus, string> = {
  em_revisao: "Em revisão",
  aguardando_correcoes: "Aguardando correções",
  aprovada: "Aprovada",
  reprovada: "Reprovada",
};

const SEVERITY_ORDER = { critico: 0, alto: 1, medio: 2, baixo: 3 } as const;
const SEVERITY_LABELS = {
  critico: "Crítico",
  alto: "Alto",
  medio: "Médio",
  baixo: "Baixo",
} as const;
const SEVERITY_STYLES = {
  critico: "border-destructive/50 bg-destructive/5",
  alto: "border-orange-500/50 bg-orange-500/5",
  medio: "border-amber-500/40 bg-amber-500/5",
  baixo: "border-border",
} as const;

type FindingView = {
  key: string;
  finding: AuditFinding;
  enrichment: FindingEnrichment | null;
  fromContract: boolean;
};

export function GoGuidePage({ sessionId }: { sessionId: string }) {
  const ws = useReviewWorkspace(sessionId);
  const { auth } = useRouteContext({ from: "__root__" });
  const canConfirmRules = can(auth.profile?.role ?? null, "financial_closing:read");
  const queryClient = useQueryClient();
  const overview = useGoOverview();
  const [tab, setTab] = useState<Tab>("guia");
  const [highlight, setHighlight] = useState<ImagePreviewHighlight | null>(null);
  const imageRef = useRef<HTMLDivElement | null>(null);

  // Ao sair da guia, painel e lista refletem aprovação/faturamento feitos aqui.
  useEffect(
    () => () => {
      void queryClient.invalidateQueries({ queryKey: GO_OVERVIEW_KEY });
      void queryClient.invalidateQueries({ queryKey: GO_CAPTURES_KEY });
    },
    [queryClient],
  );

  const guide = ws.structuredGuide;
  const blocking = useMemo(
    () => collectBlockingFindings(ws.auditReport, ws.contractIntelligenceReport, ws.conformity),
    [ws.auditReport, ws.contractIntelligenceReport, ws.conformity],
  );

  const findings = useMemo<FindingView[]>(() => {
    const out = new Map<string, FindingView>();
    const enrichedByKey = new Map<string, FindingEnrichment | null>();
    for (const e of ws.contractIntelligenceReport?.findings ?? []) {
      const key = `${e.finding.ruleId}:${e.finding.field}`;
      enrichedByKey.set(key, e.enrichment);
      if (e.finding.source === "contract" && e.finding.status === "open") {
        out.set(key, { key, finding: e.finding, enrichment: e.enrichment, fromContract: true });
      }
    }
    for (const f of ws.auditReport?.findings ?? []) {
      if (f.status !== "open") continue;
      const key = `${f.ruleId}:${f.field}`;
      if (!out.has(key)) {
        out.set(key, {
          key,
          finding: f,
          enrichment: enrichedByKey.get(key) ?? null,
          fromContract: false,
        });
      }
    }
    return [...out.values()].sort(
      (a, b) =>
        Number(b.finding.blocking) - Number(a.finding.blocking) ||
        SEVERITY_ORDER[a.finding.severity] - SEVERITY_ORDER[b.finding.severity],
    );
  }, [ws.auditReport, ws.contractIntelligenceReport]);

  const findingsByField = useMemo(() => {
    const m = new Map<string, FindingView[]>();
    for (const f of findings) m.set(f.finding.field, [...(m.get(f.finding.field) ?? []), f]);
    return m;
  }, [findings]);

  const opinionsByField = useMemo(() => {
    const m = new Map<string, FieldAuditOpinion>();
    for (const o of ws.fieldAuditReport?.opinions ?? []) m.set(o.field, o);
    return m;
  }, [ws.fieldAuditReport]);

  const billing = overview.data?.guides.find((g) => g.captureSessionId === sessionId) ?? null;
  const approval = ws.snapshot?.review.approvalStatus ?? "em_revisao";
  const lastDecision = ws.snapshot?.review.decisions.at(-1);
  const approvedWithReservation =
    approval === "aprovada" &&
    lastDecision?.status === "aprovada" &&
    lastDecision.conformityVerdict != null &&
    lastDecision.conformityVerdict !== "ok";
  const risk = ws.riskAssessmentReport?.assessment ?? null;

  const showOnPhoto = (field: string) => {
    const pos = guide?.fields[field]?.position;
    if (!pos) return;
    setHighlight({
      ...pos.normalized,
      page: pos.page,
      blocking: blocking.some((b) => b.field === field),
    });
    imageRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  if (ws.busy && !ws.snapshot) return <GoLoading label="Abrindo a guia…" />;
  if (ws.error && !ws.snapshot)
    return <GoError message={ws.error} onRetry={() => void ws.refresh()} />;
  if (!ws.snapshot) return null;

  const pipelineDone = ws.auditReport != null;
  // O resumo na sessão (não criptografado) diz se a etapa terminou mesmo quando
  // o relatório completo não pôde ser aberto — a tela nunca diz "em andamento"
  // para uma auditoria que já acabou, nem inventa achados.
  const auditStatus = ws.auditSummary?.status ?? null;
  const parserStatus = ws.parserSummary?.status ?? null;
  const pipelineState: "done" | "running" | "failed" | "unreadable" = pipelineDone
    ? "done"
    : auditStatus === "failed" || parserStatus === "failed" || ws.phase === "failed"
      ? "failed"
      : auditStatus === "completed"
        ? "unreadable"
        : "running";
  const summaryScore = ws.auditSummary?.score;
  const summaryBlocking = ws.auditSummary?.blocking;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Link
          to="/m/guias"
          search={{ filtro: "todas" }}
          className="rounded-md p-1.5 hover:bg-accent"
          aria-label="Voltar"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <h1 className="flex-1 truncate text-lg font-semibold">
          {guideTypeLabel(guide?.guideType ?? ws.auditReport?.guideType, "Guia fotografada")}
        </h1>
        <button
          type="button"
          onClick={() => void ws.refresh()}
          className="rounded-md p-1.5 hover:bg-accent"
          aria-label="Atualizar"
        >
          <RefreshCw className={`h-5 w-5 ${ws.busy ? "animate-spin" : ""}`} />
        </button>
      </div>

      {ws.conformity ? (
        <ConformityBanner
          conformity={ws.conformity}
          busy={ws.conformityBusy}
          onReaudit={() => void ws.reauditContract()}
          onOpenContract={() => setTab("contrato")}
        />
      ) : null}

      {/* Resumo da guia */}
      <GoCard>
        <div className="grid grid-cols-3 gap-2 text-center">
          <Metric
            label="Qualidade"
            value={
              ws.auditReport
                ? `${ws.auditReport.score.overall}`
                : summaryScore != null
                  ? `${Math.round(summaryScore)}`
                  : "—"
            }
            sub={
              ws.auditReport || summaryScore != null
                ? "de 100"
                : pipelineState === "running"
                  ? "auditando"
                  : ""
            }
          />
          <Metric
            label="Pontos de glosa"
            value={
              pipelineDone
                ? String(findings.length)
                : ws.auditSummary?.totalFindings != null
                  ? String(ws.auditSummary.totalFindings)
                  : "—"
            }
            sub={
              blocking.length
                ? `${blocking.length} bloqueante(s)`
                : pipelineDone
                  ? "nenhum bloqueante"
                  : ""
            }
            danger={blocking.length > 0 || summaryBlocking === true}
          />
          <Metric
            label="Risco de glosa"
            value={risk ? `${Math.round(risk.estimatedDenialProbability * 100)}%` : "—"}
            sub={risk ? risk.overallRiskLevel : ""}
            danger={risk?.overallRiskLevel === "Alto" || risk?.overallRiskLevel === "Crítico"}
          />
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs">
          <span>
            Revisão:{" "}
            <strong>
              {approvedWithReservation ? "Aprovada com ressalva" : APPROVAL_LABELS[approval]}
            </strong>
          </span>
          {billing ? (
            <span className="flex items-center gap-2">
              <StageBadge stage={billing.stage} />
              <strong className="tabular-nums">{formatBRL(billing.totalValue)}</strong>
            </span>
          ) : (
            <span className="text-muted-foreground">sem guia de faturamento ainda</span>
          )}
        </div>
        <PipelineNotice state={pipelineState} />
      </GoCard>

      <div ref={imageRef} className="scroll-mt-20">
        <CaptureImagePreview
          src={ws.previewUrl}
          alt="Foto da guia"
          mimeType={ws.snapshot.file?.mimeType}
          highlight={highlight}
        />
        {highlight ? (
          <button
            type="button"
            onClick={() => setHighlight(null)}
            className="mt-1 text-xs text-primary"
          >
            Limpar destaque
          </button>
        ) : null}
      </div>

      <div className="sticky top-[calc(3.5rem+env(safe-area-inset-top))] z-20 -mx-4 bg-muted/90 px-4 py-2 backdrop-blur">
        <div className="grid grid-cols-5 gap-1 rounded-xl bg-background p-1 text-[11px] font-semibold">
          {(
            [
              ["guia", "Guia"],
              ["auditoria", `Auditoria${findings.length ? ` (${findings.length})` : ""}`],
              [
                "contrato",
                `Contrato${ws.conformity?.counts.rulesHumanPending ? ` (${ws.conformity.counts.rulesHumanPending})` : ""}`,
              ],
              ["aprovar", "Aprovar"],
              ["faturar", "Faturar"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`rounded-lg py-2 ${tab === id ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {tab === "guia" ? (
        <GuideFields
          guide={guide}
          state={guide ? "done" : parserStatus === "completed" ? "unreadable" : pipelineState}
          findingsByField={findingsByField}
          onShow={showOnPhoto}
        />
      ) : null}

      {tab === "auditoria" ? (
        <div className="space-y-3">
          {!pipelineDone ? (
            <PipelineNotice state={pipelineState} boxed />
          ) : findings.length === 0 ? (
            <GoCard className="flex items-start gap-2 text-sm">
              <CheckCircle2 className="mt-0.5 h-4 w-4 text-emerald-600" aria-hidden />
              Nenhum campo com risco de glosa encontrado pelas regras TISS/ANS e pelas cláusulas de
              contrato aprovadas. Ainda assim, confira os campos com confiança baixa na aba Guia.
            </GoCard>
          ) : (
            findings.map((f) => (
              <FindingCard
                key={f.key}
                view={f}
                label={guide?.fields[f.finding.field]?.label ?? f.finding.field}
                opinion={opinionsByField.get(f.finding.field) ?? null}
                canShow={Boolean(guide?.fields[f.finding.field]?.position)}
                onShow={() => showOnPhoto(f.finding.field)}
              />
            ))
          )}
          {risk && risk.recommendations.length > 0 ? (
            <GoCard>
              <h3 className="text-sm font-semibold">Recomendações</h3>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                {risk.recommendations.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </GoCard>
          ) : null}
          {pipelineDone ? (
            <CaptureCorrectionPanel
              sessionId={sessionId}
              phase={ws.phase}
              summary={ws.correctionSummary}
              store={ws.correctionStore}
              auditReport={ws.auditReport}
              busy={false}
              onDownloadJson={() => undefined}
              onStoreUpdated={(store) => {
                ws.setCorrectionStore(store);
                // Correção aceita pode resolver pendência — recalcula o selo no servidor.
                void ws.refresh();
              }}
              onError={(m) => ws.setError(m)}
            />
          ) : null}
        </div>
      ) : null}

      {tab === "contrato" ? (
        ws.conformity ? (
          <div className="space-y-3">
            {ws.error ? <GoError message={ws.error} /> : null}
            <ContractChecksPanel
              conformity={ws.conformity}
              busy={ws.conformityBusy}
              canConfirm={canConfirmRules}
              onConfirm={(ruleId, confirmed) => void ws.confirmContractRule(ruleId, confirmed)}
            />
          </div>
        ) : (
          <PipelineNotice state={pipelineState} boxed />
        )
      ) : null}

      {tab === "aprovar" ? (
        <div className="space-y-3">
          {ws.error ? <GoError message={ws.error} /> : null}
          {ws.conformity && ws.conformity.verdict !== "ok" ? (
            <GoCard className="flex items-start gap-2 text-sm">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden />
              <span>
                Esta guia está sem o selo OK. Aprovar agora exige justificativa e fica registrado
                como <strong>aprovação com ressalva</strong> — o selo OK só vem da auditoria.
              </span>
            </GoCard>
          ) : null}
          <ReviewApprovalPanel
            review={ws.snapshot.review}
            blockingFindings={blocking}
            busy={ws.approvalBusy}
            onSubmit={async (status, note) => {
              await ws.setApprovalStatus(status, note);
              void queryClient.invalidateQueries({ queryKey: GO_CAPTURES_KEY });
              if (status === "aprovada") setTab("faturar");
            }}
          />
        </div>
      ) : null}

      {tab === "faturar" ? (
        approval === "aprovada" ? (
          <CaptureBillingPanel sessionId={sessionId} />
        ) : (
          <GoCard className="flex items-start gap-2 text-sm text-muted-foreground">
            <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />A guia só pode ir para o
            faturamento depois de aprovada na revisão (aba Aprovar). Assim nenhum valor entra na
            previsão sem conferência humana.
          </GoCard>
        )
      ) : null}
    </div>
  );
}

function Metric({
  label,
  value,
  sub,
  danger = false,
}: {
  label: string;
  value: string;
  sub?: string;
  danger?: boolean;
}) {
  return (
    <div>
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <p className={`text-xl font-bold tabular-nums ${danger ? "text-destructive" : ""}`}>
        {value}
      </p>
      {sub ? <p className="text-[10px] text-muted-foreground">{sub}</p> : null}
    </div>
  );
}

function confidenceClass(c: number): string {
  if (c >= 85) return "text-emerald-700 dark:text-emerald-400";
  if (c >= 60) return "text-amber-700 dark:text-amber-400";
  return "text-destructive";
}

/** Confiança vem em 0–1 ou 0–100 conforme a origem; normaliza para %. */
function pct(c: number): number {
  return Math.round(c <= 1 ? c * 100 : c);
}

function GuideFields({
  guide,
  state,
  findingsByField,
  onShow,
}: {
  guide: StructuredGuide | null;
  state: "done" | "running" | "failed" | "unreadable";
  findingsByField: Map<string, FindingView[]>;
  onShow: (field: string) => void;
}) {
  if (!guide) {
    return (
      <PipelineNotice state={state === "done" ? "unreadable" : state} boxed subject="campos" />
    );
  }
  return (
    <div className="space-y-3">
      <p className="flex items-start gap-1.5 text-[11px] text-muted-foreground">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
        Valores lidos da foto. Campo com confiança baixa ou marcado em vermelho deve ser conferido
        com a guia em papel antes de aprovar.
      </p>
      {STRUCTURED_FIELD_GROUPS.filter((g) => g !== "procedimentos").map((group) => {
        const fields = guide.groups[group] ?? [];
        if (fields.length === 0) return null;
        return (
          <GoCard key={group} className="p-0">
            <h3 className="border-b border-border px-4 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {STRUCTURED_GUIDE_GROUP_LABELS[group]}
            </h3>
            <ul className="divide-y divide-border">
              {fields.map((f) => (
                <FieldRow
                  key={f.code}
                  field={f}
                  findings={findingsByField.get(f.code) ?? []}
                  onShow={onShow}
                />
              ))}
            </ul>
          </GoCard>
        );
      })}
      {guide.procedures.length > 0 ? (
        <GoCard className="p-0">
          <h3 className="border-b border-border px-4 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Procedimentos ({guide.procedures.length})
          </h3>
          <ul className="divide-y divide-border">
            {guide.procedures.map((line) => (
              <li key={line.lineNumber} className="px-4 py-2 text-sm">
                <p className="text-xs font-semibold text-muted-foreground">
                  Linha {line.lineNumber} · confiança{" "}
                  <span className={confidenceClass(pct(line.confidence))}>
                    {pct(line.confidence)}%
                  </span>
                </p>
                <dl className="mt-1 grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs">
                  {Object.values(line.fields).map((f) => (
                    <div key={f.code} className="min-w-0">
                      <dt className="truncate text-muted-foreground">{f.label}</dt>
                      <dd className="truncate font-medium">{f.value ?? "—"}</dd>
                    </div>
                  ))}
                </dl>
              </li>
            ))}
          </ul>
        </GoCard>
      ) : null}
    </div>
  );
}

function FieldRow({
  field,
  findings,
  onShow,
}: {
  field: StructuredField;
  findings: FindingView[];
  onShow: (field: string) => void;
}) {
  const missing = field.status === "missing" || !field.value;
  const c = pct(field.confidence);
  const worst = findings[0]?.finding;
  return (
    <li
      className={`px-4 py-2.5 ${worst?.blocking ? "bg-destructive/5" : findings.length ? "bg-amber-500/5" : ""}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] text-muted-foreground">{field.label}</p>
          <p
            className={`break-words text-sm font-medium ${missing ? "italic text-muted-foreground" : ""}`}
          >
            {missing ? "não encontrado na foto" : field.value}
          </p>
        </div>
        <div className="shrink-0 text-right">
          {!missing ? (
            <p className={`text-[11px] font-semibold ${confidenceClass(c)}`}>{c}%</p>
          ) : null}
          {field.position ? (
            <button
              type="button"
              onClick={() => onShow(field.code)}
              className="text-[11px] text-primary"
            >
              ver na foto
            </button>
          ) : null}
        </div>
      </div>
      {findings.map((f) => (
        <p
          key={f.key}
          className={`mt-1 flex items-start gap-1 text-xs ${f.finding.blocking ? "text-destructive" : "text-amber-700 dark:text-amber-400"}`}
        >
          {f.finding.blocking ? (
            <AlertOctagon className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          ) : (
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          )}
          {f.finding.message}
        </p>
      ))}
    </li>
  );
}

function FindingCard({
  view,
  label,
  opinion,
  canShow,
  onShow,
}: {
  view: FindingView;
  label: string;
  opinion: FieldAuditOpinion | null;
  canShow: boolean;
  onShow: () => void;
}) {
  const f = view.finding;
  const probability =
    opinion?.denialProbability ?? (view.enrichment ? view.enrichment.estimatedDenialRisk : null);
  const impactCents = view.enrichment?.estimatedFinancialImpactCents;
  return (
    <GoCard className={`space-y-2 ${SEVERITY_STYLES[f.severity]}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            {label}
          </p>
          <p className="text-sm font-semibold">{f.message}</p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <span className="rounded-full bg-background px-2 py-0.5 text-[10px] font-semibold">
            {SEVERITY_LABELS[f.severity]}
          </span>
          {f.blocking ? (
            <span className="rounded-full bg-destructive px-2 py-0.5 text-[10px] font-semibold text-destructive-foreground">
              Bloqueia envio
            </span>
          ) : null}
        </div>
      </div>
      {f.detectedValue || f.expectedValue ? (
        <dl className="grid grid-cols-2 gap-2 text-xs">
          <div>
            <dt className="text-muted-foreground">Lido na guia</dt>
            <dd className="font-medium">{f.detectedValue ?? "—"}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Esperado</dt>
            <dd className="font-medium">{f.expectedValue ?? "—"}</dd>
          </div>
        </dl>
      ) : null}
      {f.suggestedCorrection ? (
        <p className="text-xs">
          <strong>Como corrigir:</strong> {f.suggestedCorrection}
        </p>
      ) : null}
      {opinion?.explanation ? (
        <p className="text-xs text-muted-foreground">
          <strong className="text-foreground">Parecer:</strong> {opinion.explanation}
        </p>
      ) : null}
      {opinion?.contractCitation || view.enrichment?.contractualBasis ? (
        <p className="rounded-md bg-background p-2 text-[11px] text-muted-foreground">
          <strong className="text-foreground">Base contratual:</strong>{" "}
          {opinion?.contractCitation ?? view.enrichment?.contractualBasis}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
        <span>
          Regra {f.ruleId}
          {view.fromContract ? " · cláusula de contrato" : ""}
          {probability != null ? ` · chance de glosa ${pct(probability)}%` : ""}
          {impactCents ? ` · impacto ${formatBRL(impactCents / 100)}` : ""}
        </span>
        {canShow ? (
          <button
            type="button"
            onClick={onShow}
            className="inline-flex items-center gap-1 font-semibold text-primary"
          >
            <FileSearch className="h-3.5 w-3.5" aria-hidden />
            ver na foto
          </button>
        ) : null}
      </div>
    </GoCard>
  );
}

const PIPELINE_MESSAGES = {
  running: "Leitura/auditoria ainda em andamento — toque em atualizar em instantes.",
  failed:
    "O processamento desta guia falhou. Fotografe a guia de novo ou reprocesse pelo painel completo.",
  unreadable:
    "A etapa terminou, mas o relatório completo não pôde ser aberto agora. Toque em atualizar; se persistir, abra a guia no painel completo.",
} as const;

function PipelineNotice({
  state,
  boxed = false,
  subject,
}: {
  state: "done" | "running" | "failed" | "unreadable";
  boxed?: boolean;
  subject?: "campos";
}) {
  if (state === "done") return null;
  const text =
    state === "running" && subject === "campos"
      ? "Os campos ainda estão sendo lidos."
      : PIPELINE_MESSAGES[state];
  const tone = state === "failed" ? "text-destructive" : "text-muted-foreground";
  const content = (
    <p className={`flex items-start gap-2 text-xs ${tone}`}>
      {state === "running" ? (
        <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden />
      ) : (
        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
      )}
      <span>{text}</span>
    </p>
  );
  return boxed ? <GoCard>{content}</GoCard> : <div className="mt-3">{content}</div>;
}
