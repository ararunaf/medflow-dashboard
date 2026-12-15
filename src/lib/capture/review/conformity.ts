/**
 * Selo OK da guia — veredito de conformidade.
 *
 * A guia só recebe "OK" quando a auditoria confirma as DUAS coisas:
 *   1. todos os campos estão conformes: nenhum achado em aberto (da auditoria
 *      genérica ou das cláusulas do contrato) — achado resolvido por correção
 *      aceita/editada deixa de contar;
 *   2. todas as cláusulas aprovadas do contrato da operadora foram conferidas:
 *      cada uma conforme (ou não se aplica à guia) e as que a máquina não
 *      confere sozinha confirmadas por uma pessoa nesta guia.
 * E a auditoria tem de ter rodado com o conjunto de regras ATUAL — regra
 * aprovada depois derruba o OK para "reauditar".
 *
 * Aprovar uma guia sem OK continua possível (falso positivo de leitura não
 * pode travar a operação), mas exige justificativa e fica registrado como
 * aprovação com ressalva — nunca vira OK.
 *
 * Lógica pura: servidor (fonte da verdade, persiste em metadata.conformity)
 * e tela usam a mesma função.
 */
import type { AuditFinding } from "../audit/types/audit-finding";
import type { CorrectionProposal } from "../correction/types/correction-proposal";
import type { ContractIntelligenceReport } from "../contract/types/contract-intelligence-report";
import type { ContractRuleCheckResult } from "../contract/types/contract-rule-check";

export const CONFORMITY_VERDICTS = [
  "ok",
  "pendente",
  "nao_conforme",
  "reauditar",
  "sem_contrato",
  "em_analise",
] as const;

export type ConformityVerdict = (typeof CONFORMITY_VERDICTS)[number];

export const CONFORMITY_LABELS: Record<ConformityVerdict, string> = {
  ok: "OK",
  pendente: "Conferir cláusulas",
  nao_conforme: "Não conforme",
  reauditar: "Reauditar",
  sem_contrato: "Sem contrato",
  em_analise: "Em análise",
};

export type RuleConfirmation = {
  at: string;
  actorProfileId: string;
  note?: string;
};

export type ConformityFinding = {
  key: string;
  ruleId: string;
  field: string;
  message: string;
  severity: AuditFinding["severity"];
  blocking: boolean;
  source: "auditoria" | "contrato";
};

export type ConformityRuleCheck = ContractRuleCheckResult & {
  /** Não conforme, mas o achado correspondente foi resolvido por correção. */
  resolvedByCorrection?: boolean;
  confirmation?: RuleConfirmation;
};

export type ConformityCounts = {
  openFindings: number;
  resolvedFindings: number;
  rules: number;
  rulesConformes: number;
  rulesNaoConformes: number;
  rulesHumanPending: number;
  rulesHumanConfirmed: number;
  rulesNaoAplicaveis: number;
};

export type GuideConformity = {
  verdict: ConformityVerdict;
  label: string;
  /** Por que a guia não é OK (vazio quando OK). */
  reasons: string[];
  openFindings: ConformityFinding[];
  ruleChecks: ConformityRuleCheck[];
  counts: ConformityCounts;
  ruleSetFingerprint: string | null;
  currentRuleSetFingerprint: string | null;
  operatorAnsCode: string | null;
  evaluatedAt: string;
};

/** Resumo persistido em capture_sessions.metadata.conformity (listas e painel). */
export type ConformitySummaryMeta = {
  verdict: ConformityVerdict;
  counts: ConformityCounts;
  ruleSetFingerprint: string | null;
  operatorAnsCode: string | null;
  evaluatedAt: string;
};

export type ConformityInput = {
  auditDone: boolean;
  contractDone: boolean;
  auditFindings: readonly AuditFinding[] | null;
  contractReport: Pick<
    ContractIntelligenceReport,
    "findings" | "ruleChecks" | "ruleSetFingerprint" | "operatorAnsCode" | "context"
  > | null;
  corrections: readonly CorrectionProposal[] | null;
  ruleConfirmations: Readonly<Record<string, RuleConfirmation>>;
  /** Impressão digital das regras aprovadas HOJE para a operadora (null = desconhecida). */
  currentRuleSetFingerprint: string | null;
  now?: Date;
};

const RESOLVING_CORRECTION = new Set(["accepted", "edited", "applied"]);

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function evaluateGuideConformity(input: ConformityInput): GuideConformity {
  const evaluatedAt = (input.now ?? new Date()).toISOString();
  const report = input.contractReport;
  const operatorAnsCode = report?.operatorAnsCode ?? report?.context?.operator?.ansCode ?? null;

  // --- Achados: auditoria genérica + cláusulas do contrato, sem repetição.
  const resolvedByCorrection = new Set(
    (input.corrections ?? [])
      .filter((c) => RESOLVING_CORRECTION.has(c.status))
      .map((c) => `${c.ruleId}:${c.field}`),
  );
  const all = new Map<string, ConformityFinding & { open: boolean }>();
  const add = (f: AuditFinding, source: ConformityFinding["source"]) => {
    const key = `${f.ruleId}:${f.field}`;
    if (all.has(key)) return;
    const open = f.status === "open" && !resolvedByCorrection.has(key);
    all.set(key, {
      key,
      ruleId: f.ruleId,
      field: f.field,
      message: f.message,
      severity: f.severity,
      blocking: f.blocking,
      source,
      open,
    });
  };
  for (const f of input.auditFindings ?? []) add(f, "auditoria");
  for (const e of report?.findings ?? []) {
    if (e.finding.source === "contract") add(e.finding, "contrato");
  }
  const findings = [...all.values()];
  const openFindings = findings.filter((f) => f.open).map(({ open: _open, ...f }) => f);
  const openFields = new Set(openFindings.map((f) => f.field));
  const openKeys = new Set(openFindings.map((f) => f.key));

  // --- Cláusulas do contrato.
  // Cláusulas do contrato padrão (modelo) não contam no veredito: sem contrato
  // real a guia segue "sem contrato"; os achados do modelo aparecem como pendências.
  const realChecks = (report?.ruleChecks ?? []).filter((r) => !r.standardTemplate);
  const ruleChecks: ConformityRuleCheck[] = realChecks.map((r) => {
    if (r.outcome === "nao_conforme") {
      const stillOpen = r.findingKey
        ? openKeys.has(r.findingKey)
        : r.field
          ? openFields.has(r.field)
          : true;
      return stillOpen ? r : { ...r, resolvedByCorrection: true };
    }
    if (r.outcome === "verificacao_humana" && input.ruleConfirmations[r.ruleId]) {
      return { ...r, confirmation: input.ruleConfirmations[r.ruleId] };
    }
    return r;
  });

  const counts: ConformityCounts = {
    openFindings: openFindings.length,
    resolvedFindings: findings.length - openFindings.length,
    rules: ruleChecks.length,
    rulesConformes: ruleChecks.filter(
      (r) => r.outcome === "conforme" || (r.outcome === "nao_conforme" && r.resolvedByCorrection),
    ).length,
    rulesNaoConformes: ruleChecks.filter(
      (r) => r.outcome === "nao_conforme" && !r.resolvedByCorrection,
    ).length,
    rulesHumanPending: ruleChecks.filter(
      (r) => r.outcome === "verificacao_humana" && !r.confirmation,
    ).length,
    rulesHumanConfirmed: ruleChecks.filter(
      (r) => r.outcome === "verificacao_humana" && r.confirmation,
    ).length,
    rulesNaoAplicaveis: ruleChecks.filter((r) => r.outcome === "nao_aplicavel").length,
  };

  const base = {
    openFindings,
    ruleChecks,
    counts,
    ruleSetFingerprint: report?.ruleSetFingerprint ?? null,
    currentRuleSetFingerprint: input.currentRuleSetFingerprint,
    operatorAnsCode,
    evaluatedAt,
  };
  const verdict = (v: ConformityVerdict, reasons: string[]): GuideConformity => ({
    ...base,
    verdict: v,
    label: CONFORMITY_LABELS[v],
    reasons,
  });

  if (!input.auditDone || !input.contractDone) {
    return verdict("em_analise", ["A auditoria desta guia ainda não terminou."]);
  }
  if (!input.auditFindings || !report) {
    return verdict("em_analise", [
      "A auditoria terminou, mas o relatório não pôde ser aberto — tente de novo em instantes.",
    ]);
  }

  const current = input.currentRuleSetFingerprint;
  const hasCurrentRules = current != null && current !== "none";
  // Relatório antigo (antes da conferência por cláusula) ou feito com outro conjunto de regras.
  if (report.ruleChecks == null || report.ruleSetFingerprint == null) {
    if (hasCurrentRules) {
      return verdict("reauditar", [
        "Auditada antes da conferência cláusula a cláusula — reaudite com o contrato atual.",
      ]);
    }
  } else if (current != null && report.ruleSetFingerprint !== current) {
    return verdict("reauditar", [
      "As regras do contrato mudaram depois desta auditoria — reaudite para conferir com as atuais.",
    ]);
  }

  if (!operatorAnsCode) {
    return verdict("sem_contrato", [
      "Operadora não identificada na guia (Registro ANS) — não há como conferir o contrato.",
    ]);
  }
  if (ruleChecks.length === 0) {
    return verdict("sem_contrato", [
      `Nenhuma regra de contrato aprovada para a operadora ${operatorAnsCode} — envie e revise o contrato.`,
    ]);
  }

  const reasons: string[] = [];
  if (counts.openFindings > 0) {
    reasons.push(
      `${plural(counts.openFindings, "campo com pendência", "pendências nos campos")} da guia.`,
    );
  }
  if (counts.rulesNaoConformes > 0) {
    reasons.push(
      `${plural(counts.rulesNaoConformes, "cláusula do contrato não atendida", "cláusulas do contrato não atendidas")}.`,
    );
  }
  if (reasons.length > 0) return verdict("nao_conforme", reasons);

  if (counts.rulesHumanPending > 0) {
    return verdict("pendente", [
      `${plural(counts.rulesHumanPending, "cláusula precisa", "cláusulas precisam")} de conferência humana nesta guia.`,
    ]);
  }
  return verdict("ok", []);
}

export function toConformitySummary(c: GuideConformity): ConformitySummaryMeta {
  return {
    verdict: c.verdict,
    counts: c.counts,
    ruleSetFingerprint: c.ruleSetFingerprint,
    operatorAnsCode: c.operatorAnsCode,
    evaluatedAt: c.evaluatedAt,
  };
}

export function readConformitySummary(metadata: unknown): ConformitySummaryMeta | null {
  if (!metadata || typeof metadata !== "object") return null;
  const raw = (metadata as Record<string, unknown>).conformity;
  if (!raw || typeof raw !== "object") return null;
  const c = raw as Record<string, unknown>;
  if (!(CONFORMITY_VERDICTS as readonly unknown[]).includes(c.verdict)) return null;
  return c as unknown as ConformitySummaryMeta;
}

/**
 * Veredito salvo, revisto contra as regras de hoje: um OK de uma auditoria
 * feita com regras que já mudaram vira "reauditar" na lista também.
 */
export function effectiveConformityVerdict(
  summary: ConformitySummaryMeta | null,
  currentRuleSetFingerprint: string | null,
): ConformityVerdict | null {
  if (!summary) return null;
  if (
    currentRuleSetFingerprint != null &&
    summary.ruleSetFingerprint != null &&
    summary.verdict !== "em_analise" &&
    summary.ruleSetFingerprint !== currentRuleSetFingerprint
  ) {
    return "reauditar";
  }
  if (
    summary.ruleSetFingerprint == null &&
    currentRuleSetFingerprint != null &&
    currentRuleSetFingerprint !== "none" &&
    summary.verdict === "sem_contrato"
  ) {
    return "reauditar";
  }
  return summary.verdict;
}
