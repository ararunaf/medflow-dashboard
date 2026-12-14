/**
 * "Explicar com IA" do Dashboard de Risco de Glosa (server-only).
 *
 * Fluxo: dashboard atual → explicação determinística ("Como ler") → IA reescreve
 * em linguagem simples → checagem de números. Se a IA falhar ou citar números
 * que não estão no painel, devolve a explicação padrão com o motivo.
 * Só agregados vão para a IA (operadoras, tipos de guia, regras) — nenhum dado
 * de paciente.
 */
import type { ServiceCtx } from "@/lib/services/operations/types";
import { createAIProviderFactory } from "@/lib/enterprise/ai-provider/factory/ai-provider-factory";
import {
  allowedRiskAiNumbers,
  buildRiskAiMessages,
  findUngroundedNumbers,
  riskAiCacheKey,
} from "../engine/risk-dashboard-ai-explainer";
import { explainRiskDashboard } from "../engine/risk-dashboard-explainer";
import { getCaptureRiskDashboard } from "./glosa-risk-service";

export type RiskDashboardAiExplanation = {
  /** ok = texto da IA aprovado; fallback = mostrar a explicação padrão. */
  status: "ok" | "fallback" | "empty";
  text: string | null;
  /** Explicação determinística, sempre presente (fallback e conferência). */
  insights: string[];
  sampleNote: string;
  reason: string | null;
  model: string | null;
  generatedAt: string;
  cached: boolean;
};

const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX_ENTRIES = 200;
const cache = new Map<string, { at: number; value: RiskDashboardAiExplanation }>();

function cacheGet(key: string): RiskDashboardAiExplanation | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    cache.delete(key);
    return null;
  }
  return { ...hit.value, cached: true };
}

function cacheSet(key: string, value: RiskDashboardAiExplanation): void {
  if (cache.size >= CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { at: Date.now(), value });
}

export async function explainCaptureRiskDashboardWithAi(
  ctx: ServiceCtx,
): Promise<RiskDashboardAiExplanation> {
  const view = await getCaptureRiskDashboard(ctx);
  const explanation = explainRiskDashboard(view);
  const base = {
    insights: explanation.insights,
    sampleNote: explanation.sampleNote,
    generatedAt: new Date().toISOString(),
    cached: false,
  };

  if (view.topRiskCauses.length === 0) {
    return { ...base, status: "empty", text: null, reason: null, model: null };
  }

  const input = { view, explanation };
  const key = riskAiCacheKey(ctx.tenantId, input);
  const cached = cacheGet(key);
  if (cached) return cached;

  const port = createAIProviderFactory().create({ provider: "openai" });
  let response;
  try {
    response = await port.invoke({
      capability: "text-generation",
      responseFormat: "text",
      temperature: 0.2,
      maxTokens: 500,
      messages: buildRiskAiMessages(input),
      context: { tenantId: ctx.tenantId, locale: "pt-BR" },
    });
  } catch {
    response = null;
  }

  const text = response?.ok ? response.content?.trim() : "";
  if (!response?.ok || !text || response.simulated) {
    // Falha de rede/IA: não guarda em cache, para a próxima tentativa chamar de novo.
    return {
      ...base,
      status: "fallback",
      text: null,
      reason: "A IA não respondeu agora. Mostrando a explicação padrão.",
      model: null,
    };
  }

  const ungrounded = findUngroundedNumbers(text, allowedRiskAiNumbers(input));
  const result: RiskDashboardAiExplanation =
    ungrounded.length > 0
      ? {
          ...base,
          status: "fallback",
          text: null,
          reason: `A IA citou números que não estão no painel (${ungrounded
            .slice(0, 3)
            .join(", ")}), então o texto dela foi descartado. Mostrando a explicação padrão.`,
          model: response.model ?? null,
        }
      : { ...base, status: "ok", text, reason: null, model: response.model ?? null };

  cacheSet(key, result);
  return result;
}
