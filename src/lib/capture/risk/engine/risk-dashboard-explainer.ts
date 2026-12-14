/**
 * "Como ler" do Dashboard de Risco de Glosa — explicação determinística (sem IA).
 *
 * Transforma `topRiskCauses` em frases em português para o usuário entender
 * quais regras mais pesam, por quê, e o que pode ser ignorado.
 *
 * Importável no browser: só depende de tipos e de constantes de scoring-config
 * (não puxar o index de risk, que carrega node:crypto via risk-scorer).
 */
import { DEFAULT_RISK_SCORING_WEIGHTS, SEVERITY_BASE_WEIGHTS } from "../types/scoring-config";
import type { RiskCauseCount, RiskDashboardView } from "./risk-dashboard";

/** factorId por finding vem como `${ruleId}_${factor}` (ver scoringBreakdown em risk-scorer). */
const RULE_FACTOR_PATTERN = /^([A-Z]{2,4}-\d{3})_(.+)$/;

/** Fatores globais cuja contribuição média abaixo disto é tratada como ruído. */
const LOW_WEIGHT_AVG_THRESHOLD = 2;

export type RiskCauseRuleGroup = {
  ruleId: string;
  ruleName: string | null;
  totalContribution: number;
  /** Maior contagem entre as linhas da regra (≈ nº de guias onde ela ficou no top 5). */
  occurrences: number;
  lineCount: number;
  hasContractRisk: boolean;
  /** % aproximado de negativa segundo o contrato (média por ocorrência). */
  contractDenialPct: number | null;
  blocking: boolean;
};

export type RiskDashboardExplanation = {
  /** Frases dinâmicas sobre os dados atuais, em ordem de importância. */
  insights: string[];
  ruleGroups: RiskCauseRuleGroup[];
  /** Aviso sobre a amostra usada no cálculo. */
  sampleNote: string;
};

function parseFactor(cause: RiskCauseCount): { ruleId: string | null; factor: string } {
  const m = RULE_FACTOR_PATTERN.exec(cause.factorId);
  if (m) return { ruleId: m[1], factor: m[2] };
  return { ruleId: null, factor: cause.factorId };
}

function ruleLabel(group: RiskCauseRuleGroup): string {
  return group.ruleName ? `${group.ruleId} (${group.ruleName})` : group.ruleId;
}

function pct(part: number, total: number): number {
  return total > 0 ? Math.round((part / total) * 100) : 0;
}

export function groupRiskCausesByRule(
  causes: RiskCauseCount[],
  ruleNames: Record<string, string> = {},
): RiskCauseRuleGroup[] {
  const map = new Map<string, RiskCauseRuleGroup>();

  for (const cause of causes) {
    const { ruleId, factor } = parseFactor(cause);
    if (!ruleId) continue;

    const group = map.get(ruleId) ?? {
      ruleId,
      ruleName: ruleNames[ruleId] ?? null,
      totalContribution: 0,
      occurrences: 0,
      lineCount: 0,
      hasContractRisk: false,
      contractDenialPct: null,
      blocking: false,
    };

    group.totalContribution += cause.totalContribution;
    group.occurrences = Math.max(group.occurrences, cause.count);
    group.lineCount += 1;

    if (factor === "contract_rule" && cause.count > 0) {
      group.hasContractRisk = true;
      const avg = cause.totalContribution / cause.count;
      group.contractDenialPct = Math.min(
        100,
        Math.round(avg / DEFAULT_RISK_SCORING_WEIGHTS.contractRuleRisk),
      );
    }
    if (factor === "blocking") group.blocking = true;

    map.set(ruleId, group);
  }

  return [...map.values()].sort((a, b) => b.totalContribution - a.totalContribution);
}

export function explainRiskDashboard(view: RiskDashboardView): RiskDashboardExplanation {
  const causes = view.topRiskCauses;
  const sessionsAnalyzed = view.causesSample?.sessionsAnalyzed;
  const factorsPerSession = view.causesSample?.factorsPerSession ?? 5;

  const sampleNote =
    sessionsAnalyzed !== undefined
      ? `Baseado nas ${sessionsAnalyzed} guia(s) mais recentes com avaliação de risco. De cada guia entram só os ${factorsPerSession} fatores de maior peso, então "N×" conta quantas vezes o fator ficou entre os principais — não o total de guias com o problema.`
      : `De cada guia entram só os ${factorsPerSession} fatores de maior peso, então "N×" conta quantas vezes o fator ficou entre os principais — não o total de guias com o problema.`;

  if (causes.length === 0) {
    return {
      insights: ["Ainda não há guias avaliadas com causas de risco registradas."],
      ruleGroups: [],
      sampleNote,
    };
  }

  const ruleGroups = groupRiskCausesByRule(causes, view.ruleNames ?? {});
  const grandTotal = causes.reduce((sum, c) => sum + c.totalContribution, 0);
  const insights: string[] = [];

  const top = ruleGroups[0];
  if (top) {
    const share = pct(top.totalContribution, grandTotal);
    const dominant = top.totalContribution > grandTotal - top.totalContribution;
    insights.push(
      `A principal causa é ${ruleLabel(top)}: soma ${top.totalContribution} pontos, ${share}% de todo o risco listado${dominant ? " — mais que todas as outras causas juntas" : ""}.`,
    );
  }

  for (const group of ruleGroups) {
    if (group.lineCount > 1) {
      insights.push(
        `${group.ruleId} aparece em ${group.lineCount} linhas porque cada parte da pontuação é listada separadamente. Leia-as juntas: total de ${group.totalContribution} pontos.`,
      );
    }
  }

  for (const group of ruleGroups) {
    if (group.blocking) {
      insights.push(
        `${ruleLabel(group)} é bloqueante: guias com esse problema não devem ser enviadas ao faturamento antes da correção.`,
      );
    }
  }

  for (const group of ruleGroups) {
    if (group.hasContractRisk && group.contractDenialPct !== null) {
      insights.push(
        `Para ${group.ruleId}, o contrato da operadora indica cerca de ${group.contractDenialPct}% de chance de negativa.`,
      );
    }
  }

  const lowWeight = causes.filter((c) => {
    if (parseFactor(c).ruleId) return false;
    return c.count > 0 && c.totalContribution / c.count <= LOW_WEIGHT_AVG_THRESHOLD;
  });
  if (lowWeight.length > 0) {
    insights.push(
      `${lowWeight.map((c) => `"${c.label}"`).join(" e ")} pesa${lowWeight.length > 1 ? "m" : ""} pouco (até ${LOW_WEIGHT_AVG_THRESHOLD} pontos por guia) — aparece${lowWeight.length > 1 ? "m" : ""} muito, mas não exige${lowWeight.length > 1 ? "m" : ""} ação.`,
    );
  }

  return { insights, ruleGroups, sampleNote };
}

/** Legenda fixa: como cada fator vira pontos. */
export const RISK_FACTOR_LEGEND: ReadonlyArray<{ label: string; howItScores: string }> = [
  {
    label: "Severidade do finding",
    howItScores: `Crítico = ${SEVERITY_BASE_WEIGHTS.critico}, alto = ${SEVERITY_BASE_WEIGHTS.alto}, médio = ${SEVERITY_BASE_WEIGHTS.medio}, baixo = ${SEVERITY_BASE_WEIGHTS.baixo} pontos — aumenta até 1,5× quando a guia tem vários problemas abertos.`,
  },
  {
    label: "Regras contratuais",
    howItScores: `% de negativa estimado pelo contrato da operadora × ${DEFAULT_RISK_SCORING_WEIGHTS.contractRuleRisk}.`,
  },
  {
    label: "Finding bloqueante",
    howItScores: `${Math.round(15 * DEFAULT_RISK_SCORING_WEIGHTS.blockingPenalty)} pontos fixos — a guia não deve ser enviada assim.`,
  },
  {
    label: "Tipo de guia",
    howItScores: "Risco base do tipo de guia — normalmente 0 a 1 ponto.",
  },
  {
    label: "Quantidade de findings",
    howItScores: "Pequeno acréscimo quando a guia tem mais de um problema aberto.",
  },
];
