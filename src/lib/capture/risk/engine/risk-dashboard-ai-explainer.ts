/**
 * "Explicar com IA" do Dashboard de Risco de Glosa — prompt e checagem.
 *
 * A IA só reescreve, em linguagem simples, o que o "Como ler" determinístico
 * já calculou. Para não inventar números, toda cifra da resposta precisa
 * existir nos dados enviados; se não existir, a resposta é descartada e a tela
 * mostra a explicação padrão.
 *
 * Funções puras (sem rede): testáveis e reaproveitadas pelo serviço do servidor.
 */
import type { AIMessage } from "../../../enterprise/ai-provider/ports/types";
import type { RiskDashboardExplanation } from "./risk-dashboard-explainer";
import type { RiskDashboardView } from "./risk-dashboard";

/** Códigos de regra (ex.: PRC-003) não contam como "números" na checagem. */
const RULE_ID_PATTERN = /\b[A-Z]{2,4}-\d{3}\b/g;
/** Números citados no texto: inteiros ou decimais, com vírgula ou ponto. */
const NUMBER_PATTERN = /\d+(?:[.,]\d+)?/g;
/** Contagens pequenas ("2 linhas", "3 regras") são sempre aceitas. */
const ALWAYS_ALLOWED_MAX = 10;

export type RiskAiExplanationInput = {
  view: RiskDashboardView;
  explanation: RiskDashboardExplanation;
};

/** Dados enviados à IA: só agregados do painel, nenhum dado de paciente. */
export function buildRiskAiPayload({ view, explanation }: RiskAiExplanationInput) {
  return {
    guiasAvaliadas: view.totalAssessed,
    porNivel: {
      critico: view.criticalCount,
      alto: view.highCount,
      medio: view.mediumCount,
      baixo: view.lowCount,
    },
    porOperadora: view.byOperator.map((o) => ({
      operadora: o.operator,
      guias: o.count,
      scoreMedio: o.avgRiskScore,
    })),
    porTipoDeGuia: view.byGuideType.map((g) => ({
      tipo: g.guideType,
      guias: g.count,
      scoreMedio: g.avgRiskScore,
    })),
    principaisCausas: view.topRiskCauses.map((c) => ({
      causa: c.label,
      vezes: c.count,
      pontos: c.totalContribution,
    })),
    totalPorRegra: explanation.ruleGroups.map((g) => ({
      regra: g.ruleId,
      nome: g.ruleName,
      pontos: g.totalContribution,
      bloqueante: g.blocking,
      chanceDeNegativaPeloContrato: g.contractDenialPct,
    })),
    leituraPadrao: explanation.insights,
    observacaoDaAmostra: explanation.sampleNote,
  };
}

function numbersIn(text: string): string[] {
  return (text.replace(RULE_ID_PATTERN, " ").match(NUMBER_PATTERN) ?? []).map(normalizeNumber);
}

function normalizeNumber(raw: string): string {
  const n = Number(raw.replace(",", "."));
  return Number.isFinite(n) ? String(n) : raw;
}

/** Todos os números que a IA pode citar: os que estão nos dados enviados. */
export function allowedRiskAiNumbers(input: RiskAiExplanationInput): Set<string> {
  const allowed = new Set<string>();
  for (let i = 0; i <= ALWAYS_ALLOWED_MAX; i += 1) allowed.add(String(i));
  for (const n of numbersIn(JSON.stringify(buildRiskAiPayload(input)))) allowed.add(n);
  return allowed;
}

/** Números da resposta que não aparecem nos dados — se houver, a resposta é descartada. */
export function findUngroundedNumbers(text: string, allowed: ReadonlySet<string>): string[] {
  return [...new Set(numbersIn(text).filter((n) => !allowed.has(n)))];
}

export function buildRiskAiMessages(input: RiskAiExplanationInput): AIMessage[] {
  const system = [
    "Você explica o Dashboard de Risco de Glosa do MedicFlow para a equipe de faturamento de uma clínica ou cooperativa médica.",
    "Escreva em português do Brasil, frases curtas, sem jargão técnico. Explique siglas na primeira vez (TUSS = tabela de códigos de procedimentos; CID = código da doença; glosa = valor que a operadora recusa pagar).",
    "Use SOMENTE os números que aparecem nos dados. Não calcule porcentagens, médias ou totais novos, não arredonde e não estime valores em reais.",
    "Os 'pontos' são pontos de risco, não dinheiro. Não prometa resultados.",
    "Formato: texto simples, sem markdown de títulos e sem listas numeradas. Use exatamente três blocos, cada um começando pelo rótulo na própria linha:",
    "Resumo: 2 ou 3 frases sobre a situação geral.",
    "Corrigir primeiro: até 3 itens começando com '- ', do mais importante para o menos, dizendo o que fazer na prática.",
    "Atenção: 1 ou 2 frases sobre limites dos dados (use a observação da amostra).",
    "No máximo 180 palavras.",
  ].join("\n");

  const user = ["Dados do painel (JSON):", JSON.stringify(buildRiskAiPayload(input), null, 2)].join(
    "\n",
  );

  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

/** Chave de cache: muda quando qualquer número do painel muda. */
export function riskAiCacheKey(tenantId: string, input: RiskAiExplanationInput): string {
  return `${tenantId}:${JSON.stringify(buildRiskAiPayload(input))}`;
}
