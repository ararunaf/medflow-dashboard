/**
 * Contract Knowledge Agent — F2-S2.
 *
 * Extrai propostas de regra contratual a partir dos chunks indexados pelo
 * F2-S1 (knowledge_embeddings, domain='contract'). Passa sempre pelo
 * AIProviderPort (ARCH-02) — nunca chama o vendor diretamente.
 *
 * Guardrail central: toda proposta precisa citar um trecho LITERAL de um
 * chunk realmente fornecido ao modelo (citationExcerpt). Uma proposta cuja
 * citação não seja encontrada verbatim em nenhum chunk é descartada aqui —
 * não fica a critério do prompt sozinho evitar alucinação.
 */
import type { AIProviderPort } from "../../../enterprise/ai-provider/ports/ai-provider-port";
import {
  CONTRACT_RULE_CATEGORIES,
  type ContractRuleCategory,
  type ContractRuleProposal,
} from "../types/contract-rule-proposal";
import { AUTO_CHECKABLE_FIELDS, sanitizeContractRuleCheck } from "./contract-rule-check-spec";

export type ContractKnowledgeChunk = {
  id: string;
  heading: string | null;
  content: string;
};

const CATEGORY_LABELS: Record<ContractRuleCategory, string> = {
  cobertura: "Cobertura — quais procedimentos, exames ou internações o contrato cobre ou exclui",
  preco: "Preço e tabela de valores — reajuste, tabela de referência, forma de pagamento",
  pre_autorizacao:
    "Pré-autorização — quais procedimentos exigem autorização prévia e como solicitar",
  prazo: "Prazos — carência, prazo de faturamento, prazo de recurso de glosa",
  campo_obrigatorio:
    "Campos obrigatórios — dados que a guia TISS precisa conter para este contrato",
};

/** Query em linguagem natural para a busca vetorial (RAG) de cada categoria — usado por quem chama esta engine para recuperar os chunks certos antes de invocar a extração. */
export const CONTRACT_CATEGORY_RETRIEVAL_QUERIES: Record<ContractRuleCategory, string> = {
  cobertura: "cobertura de procedimentos, exames, consultas e internações; exclusões de cobertura",
  preco: "tabela de preços, valores de procedimentos, reajuste anual, forma de pagamento",
  pre_autorizacao:
    "procedimentos que exigem autorização prévia, senha de autorização, prazo de solicitação",
  prazo: "prazo de carência, prazo de faturamento, prazo para recurso de glosa",
  campo_obrigatorio:
    "campos obrigatórios na guia TISS, dados exigidos do beneficiário ou do prestador",
};

export function buildContractExtractionMessages(
  category: ContractRuleCategory,
  chunks: readonly ContractKnowledgeChunk[],
): Array<{ role: "system" | "user"; content: string }> {
  const context = chunks
    .map((c, i) => `[trecho ${i + 1}]${c.heading ? ` (${c.heading})` : ""}\n${c.content}`)
    .join("\n\n");

  return [
    {
      role: "system",
      content:
        "Você extrai regras de contrato de operadora de saúde para auditoria de faturamento TISS de uma " +
        "cooperativa médica brasileira. Responda APENAS com um array JSON de objetos no formato " +
        '{ "description": string, "justification": string, "citationHeading": string|null, "citationExcerpt": string, "confidence": number }. ' +
        "citationExcerpt DEVE ser uma cópia literal (verbatim, sem alterar uma palavra) de um trecho do texto " +
        "fornecido abaixo — nunca parafraseado. Nunca proponha uma regra que não esteja explicitamente no texto " +
        "fornecido. Se não houver nenhuma regra da categoria pedida nos trechos, responda com um array vazio: [].",
    },
    {
      role: "user",
      content:
        `Categoria: ${CATEGORY_LABELS[category]}\n\n` +
        `Trechos do contrato (cite ipsis litteris no campo citationExcerpt):\n\n${context}\n\n` +
        "Extraia as regras desta categoria presentes nos trechos acima, no formato JSON pedido.",
    },
  ];
}

function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

type RawProposal = {
  description?: unknown;
  justification?: unknown;
  citationHeading?: unknown;
  citationExcerpt?: unknown;
  confidence?: unknown;
};

export function parseContractExtractionResponse(
  raw: string,
  category: ContractRuleCategory,
  chunks: readonly ContractKnowledgeChunk[],
  extractionModel: string,
): ContractRuleProposal[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  // O modo JSON do provedor sempre devolve um objeto na raiz — o array pedido
  // no prompt chega embrulhado (ex.: { "rules": [...] }).
  if (!Array.isArray(parsed) && parsed && typeof parsed === "object") {
    parsed = Object.values(parsed as Record<string, unknown>).find(Array.isArray) ?? null;
  }
  if (!Array.isArray(parsed)) return [];

  const proposals: ContractRuleProposal[] = [];
  for (const item of parsed as RawProposal[]) {
    if (
      typeof item?.description !== "string" ||
      item.description.trim().length === 0 ||
      typeof item?.justification !== "string" ||
      item.justification.trim().length === 0 ||
      typeof item?.citationExcerpt !== "string" ||
      item.citationExcerpt.trim().length === 0 ||
      typeof item?.confidence !== "number" ||
      Number.isNaN(item.confidence) ||
      item.confidence < 0 ||
      item.confidence > 100
    ) {
      continue;
    }

    const citation = item.citationExcerpt.trim();
    // Texto extraído de PDF preserva as quebras de linha do layout; a citação
    // continua tendo de ser literal, mas sem depender de espaços/quebras.
    const normalizedCitation = collapseWhitespace(citation);
    const sourceChunk = chunks.find((c) =>
      collapseWhitespace(c.content).includes(normalizedCitation),
    );
    if (!sourceChunk) {
      // Anti-alucinação: descarta qualquer regra cuja citação não seja uma
      // cópia literal de um trecho realmente fornecido ao modelo.
      continue;
    }

    proposals.push({
      category,
      description: item.description.trim(),
      justification: item.justification.trim(),
      citationHeading:
        typeof item.citationHeading === "string" && item.citationHeading.trim().length > 0
          ? item.citationHeading.trim()
          : sourceChunk.heading,
      citationExcerpt: citation,
      sourceChunkIds: [sourceChunk.id],
      confidence: item.confidence,
      extractionModel,
    });
  }
  return proposals;
}

export async function extractContractRulesForCategory(
  port: AIProviderPort,
  category: ContractRuleCategory,
  chunks: readonly ContractKnowledgeChunk[],
): Promise<ContractRuleProposal[]> {
  if (chunks.length === 0) return [];
  const messages = buildContractExtractionMessages(category, chunks);
  const response = await port.invoke({
    capability: "structured-output",
    responseFormat: "json",
    messages,
  });
  if (!response.ok || !response.content) return [];
  return parseContractExtractionResponse(
    response.content,
    category,
    chunks,
    response.model ?? "unknown",
  );
}

/**
 * Roda a extração para todas as categorias conhecidas, dado um mapa
 * categoria → chunks já recuperados (RAG) para aquela categoria.
 */
export async function extractAllContractRuleCategories(
  port: AIProviderPort,
  chunksByCategory: Readonly<Record<ContractRuleCategory, readonly ContractKnowledgeChunk[]>>,
): Promise<ContractRuleProposal[]> {
  const results: ContractRuleProposal[] = [];
  for (const category of CONTRACT_RULE_CATEGORIES) {
    const proposals = await extractContractRulesForCategory(
      port,
      category,
      chunksByCategory[category] ?? [],
    );
    results.push(...proposals);
  }
  return results;
}

// ---------------------------------------------------------------------------
// Estudo completo do contrato (MedicFlow Go): a IA lê TODAS as cláusulas, em
// lotes, e devolve cada regra com a categoria e COMO a auditoria pode
// conferi-la na guia. Mesmas travas: citação literal conferida aqui, e os
// parâmetros da verificação precisam estar no texto (sanitizeContractRuleCheck).
// ---------------------------------------------------------------------------

const CHECK_FIELD_CODES = AUTO_CHECKABLE_FIELDS.join(", ");

export function buildContractStudyMessages(
  chunks: readonly ContractKnowledgeChunk[],
): Array<{ role: "system" | "user"; content: string }> {
  const context = chunks
    .map((c, i) => `[trecho ${i + 1}]${c.heading ? ` (${c.heading})` : ""}\n${c.content}`)
    .join("\n\n");
  const categories = CONTRACT_RULE_CATEGORIES.map((c) => `"${c}" = ${CATEGORY_LABELS[c]}`).join(
    "; ",
  );

  return [
    {
      role: "system",
      content:
        "Você é auditor de faturamento TISS de uma cooperativa médica brasileira e está estudando o contrato " +
        "de uma operadora de saúde para configurar a auditoria automática das guias. Leia TODOS os trechos e " +
        "extraia TODA regra que possa levar a glosa ou que a guia precise cumprir. Responda APENAS com JSON no " +
        'formato { "rules": [ { "category": string, "description": string, "justification": string, ' +
        '"citationHeading": string|null, "citationExcerpt": string, "confidence": number, "check": object } ] }.\n' +
        `category é uma destas: ${categories}.\n` +
        "citationExcerpt DEVE ser cópia literal (sem alterar uma palavra) de um trecho fornecido — nunca paráfrase. " +
        'Nunca proponha regra que não esteja explicitamente no texto. Sem regras nos trechos: { "rules": [] }.\n' +
        "check diz como conferir a regra na guia, em um destes formatos:\n" +
        `- { "kind": "required_fields", "fields": [códigos] } — campos obrigatórios. Códigos válidos: ${CHECK_FIELD_CODES}, beneficiary_signature, professional_signature;\n` +
        '- { "kind": "submission_deadline", "days": N, "businessDays": boolean } — prazo para apresentar a guia contado da data do atendimento;\n' +
        '- { "kind": "requires_authorization", "procedureCodes": ["8 dígitos"] } — exige senha de autorização (lista vazia = qualquer procedimento);\n' +
        '- { "kind": "excluded_procedures", "procedureCodes": ["8 dígitos"] } — procedimentos sem cobertura;\n' +
        '- { "kind": "max_procedure_value", "procedureCode": "8 dígitos", "maxValue": número em reais } — valor contratado do procedimento;\n' +
        '- { "kind": "manual", "humanCheckNote": "o que conferir" } — quando não der para conferir com os dados da guia.\n' +
        'Opcional em qualquer formato: "guideTypes": ["guia_consulta"|"guia_sadt"|"guia_honorario"] quando a cláusula vale só para esses tipos. ' +
        "Use só números, códigos e valores que estejam escritos na cláusula, e escolha um citationExcerpt que CONTENHA " +
        "esses números/códigos/valores (o revisor confere a regra pela citação). Na dúvida, use manual.",
    },
    {
      role: "user",
      content:
        `Trechos do contrato (cite ipsis litteris no campo citationExcerpt):\n\n${context}\n\n` +
        "Extraia todas as regras destes trechos no formato JSON pedido.",
    },
  ];
}

type RawStudyRule = RawProposal & { category?: unknown; check?: unknown };

export function parseContractStudyResponse(
  raw: string,
  chunks: readonly ContractKnowledgeChunk[],
  extractionModel: string,
): ContractRuleProposal[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed) && parsed && typeof parsed === "object") {
    parsed = Object.values(parsed as Record<string, unknown>).find(Array.isArray) ?? null;
  }
  if (!Array.isArray(parsed)) return [];

  const out: ContractRuleProposal[] = [];
  for (const item of parsed as RawStudyRule[]) {
    const category = item?.category;
    if (!(CONTRACT_RULE_CATEGORIES as readonly unknown[]).includes(category)) continue;
    // Reaproveita a validação e a conferência literal da citação.
    const [proposal] = parseContractExtractionResponse(
      JSON.stringify([item]),
      category as ContractRuleCategory,
      chunks,
      extractionModel,
    );
    if (!proposal) continue;
    out.push({
      ...proposal,
      check: sanitizeContractRuleCheck(item.check, proposal.citationExcerpt),
    });
  }
  return out;
}

export async function studyContractChunks(
  port: AIProviderPort,
  chunks: readonly ContractKnowledgeChunk[],
): Promise<ContractRuleProposal[]> {
  if (chunks.length === 0) return [];
  const response = await port.invoke({
    capability: "structured-output",
    responseFormat: "json",
    messages: buildContractStudyMessages(chunks),
  });
  if (!response.ok || !response.content) {
    throw new Error(response.message ?? "A IA não respondeu ao estudo do contrato.");
  }
  return parseContractStudyResponse(response.content, chunks, response.model ?? "unknown");
}
