/**
 * Verificação, cláusula a cláusula, das regras de contrato aprovadas (F2-S4,
 * ampliada para o selo OK do MedicFlow Go).
 *
 * Cada regra ai_approved traz uma verificação (ContractRuleCheck) — proposta
 * pela IA ao estudar o contrato e aprovada por humano, ou derivada da
 * cláusula literal nas regras antigas. Este motor determinístico executa a
 * verificação na guia e devolve, para TODAS as regras aplicáveis, um
 * resultado (conforme / não conforme / conferência humana / não se aplica),
 * mais os AuditFindings (source="contract") do que estiver não conforme.
 *
 * O Field Audit Agent continua sem criar achado: só sintetiza estes.
 */
import { buildAuditContext, fieldConfidence } from "../../audit/engine/audit-context";
import type { AuditFinding } from "../../audit/types/audit-finding";
import type { AuditRuleCategory } from "../../audit/types/audit-rule";
import type { StructuredGuide } from "../../parser/types/structured-guide";
import type { ContractRule } from "../types/contract-rule";
import type {
  ContractRuleCheck,
  ContractRuleCheckOutcome,
  ContractRuleCheckResult,
} from "../types/contract-rule-check";
import {
  CHECK_FIELD_LABELS,
  deriveContractRuleCheck,
  parseAttendanceDeadlineDays,
} from "./contract-rule-check-spec";

export { parseAttendanceDeadlineDays };

const DAY_MS = 86_400_000;
export const PRAZO_WARNING_DAYS = 5;
/** Margem em que a contagem de dias úteis (sem feriados) não é confiável o bastante. */
const BUSINESS_DAYS_UNCERTAINTY = 2;

const FIELD_CATEGORY: Record<string, AuditRuleCategory> = {
  attendance_date: "datas",
  execution_date: "datas",
  authorization_password: "autorizacoes",
  guide_number: "autorizacoes",
  beneficiary_card_number: "paciente",
  beneficiary_cns: "paciente",
  beneficiary_cpf: "paciente",
  beneficiary_name: "paciente",
  cid_code: "diagnostico",
  clinical_indication: "diagnostico",
  requesting_crm: "solicitante",
  requesting_name: "solicitante",
  executing_crm: "executante",
  executing_name: "executante",
  procedure_code: "procedimentos",
  total_value: "procedimentos",
  provider_cnpj: "prestador",
  provider_name: "prestador",
  operator_ans_code: "operadora",
};

function label(field: string): string {
  return CHECK_FIELD_LABELS[field] ?? field;
}

function shortId(ruleId: string): string {
  return ruleId.replace(/-/g, "").slice(0, 8).toUpperCase();
}

function clauseRef(rule: ContractRule): string {
  return rule.businessReference || rule.contract;
}

function parseIsoDate(iso: string): Date | null {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : null;
}

function todayUtc(now: Date): number {
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
}

function calendarDaysSince(date: Date, now: Date): number {
  return Math.floor((todayUtc(now) - date.getTime()) / DAY_MS);
}

/** Dias úteis (seg–sex) decorridos — feriados não são considerados. */
function businessDaysSince(date: Date, now: Date): number {
  let count = 0;
  for (let t = date.getTime() + DAY_MS; t <= todayUtc(now); t += DAY_MS) {
    const dow = new Date(t).getUTCDay();
    if (dow !== 0 && dow !== 6) count += 1;
  }
  return count;
}

function money(value: number): string {
  return value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

type Evaluation = {
  outcome: ContractRuleCheckOutcome;
  detail: string;
  findings?: Array<
    Omit<AuditFinding, "status" | "source" | "confidence"> & { confidenceField: string }
  >;
  field?: string;
};

export type ContractRuleChecksResult = {
  results: ContractRuleCheckResult[];
  findings: AuditFinding[];
};

/** Verificação da regra: a aprovada junto com ela, ou derivada da cláusula. */
export function resolveRuleCheck(rule: ContractRule): ContractRuleCheck {
  return (
    rule.check ??
    deriveContractRuleCheck(
      // Regras antigas sem verificação: categoria vem do campo auditFields.
      rule.auditFields?.includes("authorization_password")
        ? "pre_autorizacao"
        : rule.auditFields?.includes("attendance_date") && rule.auditFields.length === 1
          ? "prazo"
          : "campo_obrigatorio",
      rule.description,
      rule.citationExcerpt ?? "",
    )
  );
}

export function evaluateContractRuleChecks(
  guide: StructuredGuide,
  rules: readonly ContractRule[],
  existingFindings: readonly AuditFinding[],
  now: Date = new Date(),
): ContractRuleChecksResult {
  const ctx = buildAuditContext(guide);
  const flagged = new Set(existingFindings.map((f) => f.field));
  const results: ContractRuleCheckResult[] = [];
  const findings: AuditFinding[] = [];

  const procedureCodes = ctx.allProcedureCodes();
  const isMissing = (field: string): boolean => {
    if (field === "procedure_code") return procedureCodes.length === 0;
    if (field === "total_value") {
      return (
        ctx.isMissing("total_value") &&
        !guide.procedures.some((l) => (l.fields.total_value?.value ?? "").trim() !== "")
      );
    }
    return ctx.isMissing(field);
  };

  /** Linhas (código, valor) da guia — consulta traz no cabeçalho, SP/SADT nas linhas. */
  const valuedLines = (): Array<{ code: string; value: number | null }> => {
    const lines: Array<{ code: string; value: number | null }> = [];
    const top = ctx.getValue("procedure_code");
    if (top && guide.procedures.length === 0) {
      const v = Number(ctx.getValue("total_value"));
      lines.push({ code: top, value: Number.isFinite(v) && v > 0 ? v : null });
    }
    for (const line of guide.procedures) {
      const code = line.fields.procedure_code?.value;
      if (!code) continue;
      const v = Number(line.fields.total_value?.value);
      lines.push({ code, value: Number.isFinite(v) && v > 0 ? v : null });
    }
    return lines;
  };

  for (const rule of rules) {
    if (rule.origin !== "ai_approved" && rule.origin !== "standard_template") continue;
    // Contrato padrão (modelo): orienta, mas não bloqueia — não é o contrato real.
    const isTemplate = rule.origin === "standard_template";
    const check = resolveRuleCheck(rule);
    const ref = clauseRef(rule);
    const id = shortId(rule.ruleId);
    const evaluateCheck = (c: ContractRuleCheck): Evaluation => {
      switch (c.kind) {
        case "required_fields": {
          const missing = c.fields.filter(isMissing);
          if (missing.length === 0) {
            return {
              outcome: "conforme",
              detail: `Preenchidos: ${c.fields.map(label).join(", ")}.`,
            };
          }
          // Um achado por campo vazio que a auditoria ainda não apontou.
          const fresh = missing.filter((f) => !flagged.has(f));
          return {
            outcome: "nao_conforme",
            detail: `Não preenchido(s): ${missing.map(label).join(", ")}.`,
            field: missing[0],
            findings: fresh.map((f) => ({
              ruleId: `CTR-OBR-${id}`,
              category: FIELD_CATEGORY[f] ?? "operadora",
              field: f,
              severity: "alto" as const,
              message: `${label(f)} não preenchido — obrigatório pelo contrato (${ref}).`,
              detectedValue: null,
              expectedValue: `${label(f)} preenchido`,
              suggestedCorrection: `Preencha ${label(f)} antes do envio à operadora.`,
              blocking: true,
              confidenceField: f,
            })),
          };
        }
        case "submission_deadline": {
          const raw = ctx.getValue("attendance_date");
          const date = raw ? parseIsoDate(raw) : null;
          if (!date) {
            return {
              outcome: "verificacao_humana",
              detail: `Data do atendimento não lida — confira o prazo de ${c.days} dias.`,
              field: "attendance_date",
            };
          }
          const elapsed = c.businessDays
            ? businessDaysSince(date, now)
            : calendarDaysSince(date, now);
          const remaining = c.days - elapsed;
          const unit = c.businessDays ? "dias úteis" : "dias";
          if (c.businessDays && Math.abs(remaining) <= BUSINESS_DAYS_UNCERTAINTY) {
            return {
              outcome: "verificacao_humana",
              detail: `${elapsed} de ${c.days} ${unit} (feriados não contados) — confira o prazo no calendário.`,
              field: "attendance_date",
            };
          }
          if (remaining < 0) {
            return {
              outcome: "nao_conforme",
              detail: `Prazo vencido: ${elapsed} ${unit} desde o atendimento, limite de ${c.days}.`,
              field: "attendance_date",
              findings: [
                {
                  ruleId: `CTR-PRZ-${id}`,
                  category: "datas",
                  field: "attendance_date",
                  severity: "critico",
                  message: `Prazo contratual de apresentação vencido: ${elapsed} ${unit} desde o atendimento, limite de ${c.days} ${unit} (${ref}).`,
                  detectedValue: raw,
                  expectedValue: `Apresentação em até ${c.days} ${unit} após o atendimento`,
                  suggestedCorrection:
                    "Guia sujeita a glosa por decurso de prazo. Avalie negociação com a operadora antes de enviar.",
                  blocking: true,
                  confidenceField: "attendance_date",
                },
              ],
            };
          }
          return {
            outcome: "conforme",
            detail:
              remaining <= PRAZO_WARNING_DAYS
                ? `Dentro do prazo, mas vence em ${remaining} dia(s): ${elapsed} de ${c.days} ${unit}. Priorize o envio.`
                : `Dentro do prazo: ${elapsed} de ${c.days} ${unit}.`,
            field: "attendance_date",
          };
        }
        case "requires_authorization": {
          const applicable = c.procedureCodes.length
            ? procedureCodes.filter((code) => c.procedureCodes.includes(code))
            : procedureCodes;
          if (c.procedureCodes.length && applicable.length === 0) {
            return {
              outcome: procedureCodes.length ? "nao_aplicavel" : "verificacao_humana",
              detail: procedureCodes.length
                ? "Nenhum procedimento da guia exige autorização por esta cláusula."
                : "Nenhum código de procedimento lido — confira se algum exige autorização.",
            };
          }
          if (!isMissing("authorization_password")) {
            return {
              outcome: "conforme",
              detail: "Senha de autorização preenchida.",
              field: "authorization_password",
            };
          }
          const which = applicable.length ? ` (${applicable.join(", ")})` : "";
          return {
            outcome: "nao_conforme",
            detail: `Sem senha de autorização${which}.`,
            field: "authorization_password",
            ...(flagged.has("authorization_password")
              ? {}
              : {
                  findings: [
                    {
                      ruleId: `CTR-AUT-${id}`,
                      category: "autorizacoes",
                      field: "authorization_password",
                      severity: "critico",
                      message: `Procedimento exige autorização prévia e a guia não tem senha${which} (${ref}).`,
                      detectedValue: null,
                      expectedValue: "Senha de autorização da operadora",
                      suggestedCorrection:
                        "Solicite/inclua a senha de autorização antes do envio — sem ela a glosa é certa.",
                      blocking: true,
                      confidenceField: "authorization_password",
                    },
                  ],
                }),
          };
        }
        case "excluded_procedures": {
          if (procedureCodes.length === 0) {
            return {
              outcome: "verificacao_humana",
              detail:
                "Nenhum código de procedimento lido — confira se há procedimento sem cobertura.",
            };
          }
          const hits = procedureCodes.filter((code) => c.procedureCodes.includes(code));
          if (hits.length === 0) {
            return { outcome: "conforme", detail: "Nenhum procedimento sem cobertura na guia." };
          }
          return {
            outcome: "nao_conforme",
            detail: `Procedimento sem cobertura pelo contrato: ${hits.join(", ")}.`,
            field: "procedure_code",
            findings: [
              {
                ruleId: `CTR-EXC-${id}`,
                category: "procedimentos",
                field: "procedure_code",
                severity: "critico",
                message: `Procedimento ${hits.join(", ")} sem cobertura pelo contrato (${ref}).`,
                detectedValue: hits.join(", "),
                expectedValue: "Procedimento coberto pelo contrato",
                suggestedCorrection:
                  "Confirme o código. Se correto, não envie para esta operadora sem autorização específica.",
                blocking: true,
                confidenceField: "procedure_code",
              },
            ],
          };
        }
        case "max_procedure_value": {
          const lines = valuedLines().filter((l) => l.code === c.procedureCode);
          if (lines.length === 0) {
            return { outcome: "nao_aplicavel", detail: `${c.procedureCode} não está na guia.` };
          }
          if (lines.some((l) => l.value == null)) {
            return {
              outcome: "verificacao_humana",
              detail: `Valor de ${c.procedureCode} não lido — confira o limite de ${money(c.maxValue)}.`,
              field: "total_value",
            };
          }
          const over = lines.filter((l) => (l.value ?? 0) > c.maxValue + 0.005);
          if (over.length === 0) {
            return {
              outcome: "conforme",
              detail: `${c.procedureCode} dentro do valor contratado (${money(c.maxValue)}).`,
              field: "total_value",
            };
          }
          const charged = over.map((l) => money(l.value ?? 0)).join(", ");
          return {
            outcome: "nao_conforme",
            detail: `${c.procedureCode} cobrado ${charged}, contrato prevê até ${money(c.maxValue)}.`,
            field: "total_value",
            findings: [
              {
                ruleId: `CTR-VAL-${id}`,
                category: "procedimentos",
                field: "total_value",
                severity: "alto",
                message: `${c.procedureCode} cobrado acima do valor contratado: ${charged} (limite ${money(c.maxValue)}, ${ref}).`,
                detectedValue: charged,
                expectedValue: `Até ${money(c.maxValue)}`,
                suggestedCorrection: "Ajuste o valor ao contratado — a diferença será glosada.",
                blocking: true,
                confidenceField: "total_value",
              },
            ],
          };
        }
        case "manual":
          return {
            outcome: "verificacao_humana",
            detail: c.humanCheckNote ?? "Cláusula sem verificação automática — confira na guia.",
          };
      }
    };

    let ev: Evaluation;

    if (check.guideTypes?.length && guide.guideType === "unknown") {
      ev = {
        outcome: "verificacao_humana",
        detail: "Tipo de guia não identificado na foto — confira se a cláusula se aplica.",
      };
    } else if (check.guideTypes?.length && !check.guideTypes.includes(guide.guideType as never)) {
      ev = { outcome: "nao_aplicavel", detail: "Cláusula de outro tipo de guia." };
    } else {
      ev = evaluateCheck(check);
    }

    if (ev.outcome === "conforme" && check.humanCheckNote) {
      ev = {
        outcome: "verificacao_humana",
        detail: `${ev.detail} Falta conferir: ${check.humanCheckNote}`,
      };
    }

    let findingKey: string | undefined;
    for (const { confidenceField, ...base } of ev.findings ?? []) {
      findingKey ??= `${base.ruleId}:${base.field}`;
      findings.push({
        ...base,
        ...(isTemplate
          ? {
              blocking: false,
              message: `${base.message} [Contrato padrão/modelo — cadastre o contrato real da operadora para confirmar.]`,
            }
          : {}),
        status: "open",
        source: "contract",
        confidence: fieldConfidence(ctx, confidenceField),
      });
      flagged.add(base.field);
    }

    results.push({
      ruleId: rule.ruleId,
      description: rule.description,
      clause: ref,
      citationExcerpt: rule.citationExcerpt ?? "",
      checkKind: check.kind,
      outcome: ev.outcome,
      detail: ev.detail,
      ...(findingKey ? { findingKey } : {}),
      ...(ev.field ? { field: ev.field } : {}),
      ...(isTemplate ? { standardTemplate: true } : {}),
    });
  }
  return { results, findings };
}

/** Compatibilidade: só os achados (usado onde o resultado por cláusula não interessa). */
export function evaluateContractFieldChecks(
  guide: StructuredGuide,
  rules: readonly ContractRule[],
  existingFindings: readonly AuditFinding[],
  now: Date = new Date(),
): AuditFinding[] {
  return evaluateContractRuleChecks(guide, rules, existingFindings, now).findings;
}
