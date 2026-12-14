import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  HelpCircle,
  ShieldAlert,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import type { RiskDashboardView } from "@/lib/capture/risk";
// Import direto do arquivo (não do index de risk, que carrega node:crypto).
import {
  explainRiskDashboard,
  RISK_FACTOR_LEGEND,
} from "@/lib/capture/risk/engine/risk-dashboard-explainer";
import type { RiskDashboardAiExplanation } from "@/lib/capture/risk/services/risk-dashboard-ai-service";
import {
  fetchCaptureRiskDashboard,
  fetchCaptureRiskDashboardAiExplanation,
} from "../services/risk-client";

function MetricCard({
  label,
  value,
  icon: Icon,
  accent,
}: {
  label: string;
  value: number;
  icon: typeof ShieldAlert;
  accent?: string;
}) {
  return (
    <div className="rounded-md border bg-background p-3">
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Icon className="h-3.5 w-3.5" />
        {label}
      </div>
      <p className={`mt-1 text-2xl font-bold ${accent ?? ""}`}>{value}</p>
    </div>
  );
}

function HowToReadPanel({ dashboard }: { dashboard: RiskDashboardView }) {
  const explanation = useMemo(() => explainRiskDashboard(dashboard), [dashboard]);

  return (
    <div
      id="capture-risk-how-to-read"
      className="rounded-md border border-primary/30 bg-primary/5 p-3 space-y-3 text-sm"
      data-testid="risk-how-to-read"
    >
      <div>
        <h3 className="text-xs font-semibold uppercase tracking-wide text-primary mb-1">
          O que os dados mostram agora
        </h3>
        <ul className="list-disc space-y-1 pl-5" data-testid="risk-how-to-read-insights">
          {explanation.insights.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>

      <div>
        <h3 className="text-xs font-semibold uppercase tracking-wide text-primary mb-1">
          Como ler cada linha do Top 10
        </h3>
        <p>
          <span className="font-mono text-xs">PRC-003: Regras contratuais — 6× — contrib. 156</span>
        </p>
        <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
          <li>
            <strong className="text-foreground">Código antes dos dois-pontos</strong>: a regra de
            auditoria que disparou. Depois dos dois-pontos: qual parte da pontuação está sendo
            somada.
          </li>
          <li>
            <strong className="text-foreground">N×</strong>: quantas vezes esse fator ficou entre os
            de maior peso de uma guia.
          </li>
          <li>
            <strong className="text-foreground">contrib.</strong>: soma dos pontos de risco desse
            fator. Não é valor em reais nem porcentagem. A lista é ordenada por esse número.
          </li>
        </ul>
      </div>

      {explanation.ruleGroups.length > 0 ? (
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-primary mb-1">
            Total por regra
          </h3>
          <ul className="space-y-1" data-testid="risk-how-to-read-rules">
            {explanation.ruleGroups.map((group) => (
              <li
                key={group.ruleId}
                className="flex justify-between gap-2 rounded border bg-background px-2 py-1"
              >
                <span>
                  <span className="font-mono text-xs mr-2">{group.ruleId}</span>
                  {group.ruleName ?? ""}
                  {group.blocking ? (
                    <span className="ml-2 text-xs font-semibold text-red-600">bloqueante</span>
                  ) : null}
                </span>
                <span className="text-xs text-muted-foreground whitespace-nowrap">
                  {group.totalContribution} pontos
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div>
        <h3 className="text-xs font-semibold uppercase tracking-wide text-primary mb-1">
          Como cada fator vira pontos
        </h3>
        <dl className="space-y-1">
          {RISK_FACTOR_LEGEND.map((item) => (
            <div key={item.label}>
              <dt className="inline font-medium">{item.label}: </dt>
              <dd className="inline text-muted-foreground">{item.howItScores}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-1 text-muted-foreground">
          A pontuação de cada guia vai de 0 a 100: a partir de 70 é Crítico, de 45 é Alto, de 20 é
          Médio.
        </p>
      </div>

      <p className="text-xs text-muted-foreground border-t pt-2">{explanation.sampleNote}</p>
    </div>
  );
}

function AiExplanationPanel({
  busy,
  error,
  result,
  onRetry,
}: {
  busy: boolean;
  error: string | null;
  result: RiskDashboardAiExplanation | null;
  onRetry: () => void;
}) {
  return (
    <div
      id="capture-risk-ai-explanation"
      className="rounded-md border border-violet-300/60 bg-violet-50/60 p-3 space-y-2 text-sm dark:bg-violet-950/20"
      data-testid="risk-ai-explanation"
      aria-live="polite"
    >
      <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-violet-700 dark:text-violet-300">
        <Sparkles className="h-3.5 w-3.5" aria-hidden />
        Explicação com IA
      </div>

      {busy ? <p className="text-muted-foreground">A IA está lendo os números do painel…</p> : null}

      {!busy && error ? (
        <div className="space-y-2">
          <p className="text-destructive">Não foi possível gerar a explicação: {error}</p>
          <Button type="button" variant="outline" size="sm" className="h-7" onClick={onRetry}>
            Tentar de novo
          </Button>
        </div>
      ) : null}

      {!busy && result?.status === "empty" ? (
        <p className="text-muted-foreground">
          Ainda não há guias avaliadas com causas de risco para explicar.
        </p>
      ) : null}

      {!busy && result?.status === "ok" && result.text ? (
        <>
          <div className="whitespace-pre-line leading-relaxed" data-testid="risk-ai-text">
            {result.text}
          </div>
          <p className="border-t pt-2 text-xs text-muted-foreground">
            Gerado por IA a partir dos números deste painel
            {result.model ? ` (${result.model})` : ""}. Os números citados foram conferidos
            automaticamente com o painel; confira a orientação antes de agir.
          </p>
        </>
      ) : null}

      {!busy && result?.status === "fallback" ? (
        <div className="space-y-2" data-testid="risk-ai-fallback">
          <p className="text-xs text-amber-700 dark:text-amber-400">{result.reason}</p>
          <ul className="list-disc space-y-1 pl-5">
            {result.insights.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">{result.sampleNote}</p>
          <Button type="button" variant="outline" size="sm" className="h-7" onClick={onRetry}>
            Tentar a IA de novo
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export function CaptureRiskDashboard() {
  const [dashboard, setDashboard] = useState<RiskDashboardView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showHowToRead, setShowHowToRead] = useState(false);
  const [showAi, setShowAi] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiResult, setAiResult] = useState<RiskDashboardAiExplanation | null>(null);

  const loadAi = useCallback(async () => {
    setAiBusy(true);
    setAiError(null);
    try {
      setAiResult(await fetchCaptureRiskDashboardAiExplanation());
    } catch (err) {
      setAiError(err instanceof Error ? err.message : String(err));
    } finally {
      setAiBusy(false);
    }
  }, []);

  const load = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const data = await fetchCaptureRiskDashboard();
      setDashboard(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section
      className="rounded-lg border bg-card p-4 shadow-sm space-y-4"
      data-testid="capture-risk-dashboard"
    >
      <div className="flex items-center gap-2">
        <BarChart3 className="h-4 w-4 text-primary" />
        <h2 className="text-sm font-semibold">Dashboard — Risco de Glosa</h2>
        {dashboard ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="ml-auto h-7"
            aria-expanded={showAi}
            aria-controls="capture-risk-ai-explanation"
            disabled={aiBusy}
            onClick={() => {
              const next = !showAi;
              setShowAi(next);
              // Só chama a IA ao abrir e se ainda não há resposta (cada chamada tem custo).
              if (next && !aiResult && !aiBusy) void loadAi();
            }}
            data-testid="risk-ai-toggle"
          >
            <Sparkles />
            {showAi ? "Fechar IA" : "Explicar com IA"}
          </Button>
        ) : null}
        {dashboard ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7"
            aria-expanded={showHowToRead}
            aria-controls="capture-risk-how-to-read"
            onClick={() => setShowHowToRead((v) => !v)}
            data-testid="risk-how-to-read-toggle"
          >
            <HelpCircle />
            {showHowToRead ? "Fechar" : "Como ler"}
          </Button>
        ) : null}
      </div>

      {dashboard && showAi ? (
        <AiExplanationPanel
          busy={aiBusy}
          error={aiError}
          result={aiResult}
          onRetry={() => void loadAi()}
        />
      ) : null}

      {dashboard && showHowToRead ? <HowToReadPanel dashboard={dashboard} /> : null}

      {error ? <p className="text-sm text-destructive">{error}</p> : null}

      {!dashboard && busy ? (
        <p className="text-sm text-muted-foreground">Carregando indicadores…</p>
      ) : null}

      {dashboard ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <MetricCard
              label="Guias com risco crítico"
              value={dashboard.criticalCount}
              icon={ShieldAlert}
              accent="text-red-600"
            />
            <MetricCard
              label="Guias com risco alto"
              value={dashboard.highCount}
              icon={AlertTriangle}
              accent="text-orange-600"
            />
            <MetricCard label="Total avaliadas" value={dashboard.totalAssessed} icon={TrendingUp} />
            <MetricCard
              label="Risco médio/baixo"
              value={dashboard.mediumCount + dashboard.lowCount}
              icon={BarChart3}
            />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">
                Distribuição por operadora
              </h3>
              {dashboard.byOperator.length > 0 ? (
                <ul className="space-y-1 text-sm" data-testid="risk-by-operator">
                  {dashboard.byOperator.map((item) => (
                    <li
                      key={item.operator}
                      className="flex justify-between rounded border bg-muted/30 px-2 py-1"
                    >
                      <span>{item.operator}</span>
                      <span className="text-muted-foreground">
                        {item.count} guia(s) — score médio {item.avgRiskScore}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">Nenhuma guia avaliada ainda.</p>
              )}
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">
                Distribuição por tipo de guia
              </h3>
              {dashboard.byGuideType.length > 0 ? (
                <ul className="space-y-1 text-sm" data-testid="risk-by-guide-type">
                  {dashboard.byGuideType.map((item) => (
                    <li
                      key={item.guideType}
                      className="flex justify-between rounded border bg-muted/30 px-2 py-1"
                    >
                      <span className="font-mono text-xs">{item.guideType}</span>
                      <span className="text-muted-foreground">
                        {item.count} — média {item.avgRiskScore}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">Nenhuma guia avaliada ainda.</p>
              )}
            </div>
          </div>

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">
              Top 10 causas de risco
            </h3>
            {dashboard.topRiskCauses.length > 0 ? (
              <ul className="space-y-1 text-sm" data-testid="top-risk-causes">
                {dashboard.topRiskCauses.map((cause, i) => (
                  <li
                    key={cause.factorId}
                    className="flex items-center justify-between rounded border bg-background px-2 py-1"
                  >
                    <span>
                      <span className="font-mono text-primary mr-2">#{i + 1}</span>
                      {cause.label}
                    </span>
                    <span className="text-muted-foreground text-xs">
                      {cause.count}× — contrib. {cause.totalContribution}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">Sem dados de causas ainda.</p>
            )}
          </div>
        </>
      ) : null}
    </section>
  );
}
