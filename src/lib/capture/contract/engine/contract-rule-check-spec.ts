/**
 * Especificação da verificação de cada cláusula (ContractRuleCheck):
 *   - sanitize: valida o que a IA propôs e corta o que não estiver
 *     LITERALMENTE na cláusula (número de dias, código TUSS, valor) — a IA não
 *     pode inventar parâmetro de auditoria;
 *   - derive: regras aprovadas antes de existir a verificação estruturada
 *     ganham uma a partir do texto da cláusula (mesmas heurísticas da F2-S4);
 *   - describe: frase em português para o revisor ver o que será conferido.
 *
 * Lógica pura — sem Supabase, sem LLM.
 */
import { CONTRACT_RULE_CHECK_KINDS, type ContractRuleCheck } from "../types/contract-rule-check";

/** Minúsculas e sem acento — o texto vem do PDF/LLM com acentuação variável. */
export function normalizeClauseText(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/**
 * Campos que o parser TISS lê da foto como texto — só estes podem ser
 * conferidos automaticamente como "preenchidos".
 */
export const AUTO_CHECKABLE_FIELDS = [
  "attendance_date",
  "authorization_password",
  "beneficiary_card_number",
  "beneficiary_cns",
  "beneficiary_cpf",
  "beneficiary_name",
  "cid_code",
  "clinical_indication",
  "executing_crm",
  "executing_name",
  "execution_date",
  "guide_number",
  "operator_ans_code",
  "procedure_code",
  "provider_cnpj",
  "provider_name",
  "requesting_crm",
  "requesting_name",
  "total_value",
] as const;

const AUTO_CHECKABLE = new Set<string>(AUTO_CHECKABLE_FIELDS);

export const CHECK_FIELD_LABELS: Record<string, string> = {
  attendance_date: "Data do atendimento",
  authorization_password: "Senha de autorização",
  beneficiary_card_number: "Carteirinha do beneficiário",
  beneficiary_cns: "CNS do beneficiário",
  beneficiary_cpf: "CPF do beneficiário",
  beneficiary_name: "Nome do beneficiário",
  beneficiary_signature: "Assinatura do beneficiário",
  cid_code: "CID-10",
  clinical_indication: "Indicação clínica",
  executing_crm: "CRM do executante",
  executing_name: "Nome do executante",
  execution_date: "Data de execução",
  guide_number: "Número da guia",
  operator_ans_code: "Registro ANS",
  procedure_code: "Código TUSS",
  professional_signature: "Assinatura do profissional",
  provider_cnpj: "CNPJ do contratado",
  provider_name: "Nome do contratado",
  requesting_crm: "CRM do solicitante",
  requesting_name: "Nome do solicitante",
  total_value: "Valor total",
};

const GUIDE_TYPES = ["guia_consulta", "guia_sadt", "guia_honorario"] as const;

/**
 * Campos de guia citados num trecho de "campo obrigatório". Avalia por
 * segmento (separado por vírgula/ponto e vírgula/dois-pontos) para que
 * "nome e CRM do profissional solicitante" vire requesting_name +
 * requesting_crm, sem confundir com o executante citado em outro segmento.
 */
export function fieldsMentionedIn(text: string): string[] {
  const fields = new Set<string>();
  for (const segment of normalizeClauseText(text).split(/[,;:]/)) {
    const has = (re: RegExp) => re.test(segment);
    if (has(/assinatura/)) {
      if (has(/benefici|responsavel/)) fields.add("beneficiary_signature");
      if (has(/profissional|executante|medico/)) fields.add("professional_signature");
      continue;
    }
    if (has(/solicitante/)) {
      if (has(/\bnome\b/)) fields.add("requesting_name");
      if (has(/\bcrm\b/)) fields.add("requesting_crm");
    }
    if (has(/executante/)) {
      if (has(/\bnome\b/)) fields.add("executing_name");
      if (has(/\bcrm\b/)) fields.add("executing_crm");
    }
    if (has(/carteir/)) fields.add("beneficiary_card_number");
    if (has(/nome do benefici/)) fields.add("beneficiary_name");
    if (has(/\bcpf\b/)) fields.add("beneficiary_cpf");
    if (has(/\bcns\b|cartao nacional de saude/)) fields.add("beneficiary_cns");
    if (has(/\bcid\b/)) fields.add("cid_code");
    if (has(/indicacao clinica/)) fields.add("clinical_indication");
    if (has(/codigo tuss|codigo do procedimento/)) fields.add("procedure_code");
    if (has(/data do atendimento/)) fields.add("attendance_date");
    if (has(/data de execucao/)) fields.add("execution_date");
    if (has(/\bsenha\b/)) fields.add("authorization_password");
    if (has(/numero da guia/)) fields.add("guide_number");
    if (has(/\bcnpj\b/)) fields.add("provider_cnpj");
    if (has(/registro ans/)) fields.add("operator_ans_code");
  }
  return [...fields];
}

/** "em até 30 (trinta) dias corridos contados da data do atendimento" → 30. Dias úteis não são aproximados. */
export function parseAttendanceDeadlineDays(citation: string): number | null {
  const m = normalizeClauseText(citation).match(
    /em ate (\d+)\s*(?:\([^)]*\)\s*)?dias(\s+uteis)?[^.]*?data do atendimento/,
  );
  if (!m || m[2]) return null;
  const days = Number(m[1]);
  return Number.isFinite(days) && days > 0 ? days : null;
}

/** Cláusula que cita só SP/SADT (e não "todas as guias") vale só para guia_sadt. */
function guideTypesFromText(text: string): ContractRuleCheck["guideTypes"] {
  const t = normalizeClauseText(text);
  if (/sp\/sadt/.test(t) && !/todas as guias/.test(t)) return ["guia_sadt"];
  return undefined;
}

function digitsOnly(text: string): string {
  return text.replace(/\D/g, "");
}

/** Códigos TUSS (8 dígitos, com ou sem pontuação) citados literalmente. */
export function tussCodesIn(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/\b\d{2}[.\s]?\d{2}[.\s]?\d{2}[.\s]?\d{2}(?:-\d)?\b/g)) {
    const code = digitsOnly(m[0]).slice(0, 8);
    if (code.length === 8) out.add(code);
  }
  return [...out];
}

/** O valor aparece na cláusula (R$ 1.234,56 / 1234,56 / 1234.56 / 1234)? */
function citationMentionsValue(citation: string, value: number): boolean {
  const cents = Math.round(value * 100);
  for (const m of citation.matchAll(/\d[\d.\s]*(?:,\d{1,2})?/g)) {
    const raw = m[0].trim();
    const parsed = raw.includes(",")
      ? Number(raw.replace(/[.\s]/g, "").replace(",", "."))
      : Number(raw.replace(/\s/g, "").replace(/\.(?=\d{3}\b)/g, ""));
    if (Number.isFinite(parsed) && Math.round(parsed * 100) === cents) return true;
  }
  return false;
}

function citationMentionsInteger(citation: string, n: number): boolean {
  return new RegExp(`(^|\\D)${n}(\\D|$)`).test(citation);
}

function cleanNote(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const t = value.trim().slice(0, 300);
  return t.length > 0 ? t : undefined;
}

function cleanGuideTypes(value: unknown): ContractRuleCheck["guideTypes"] {
  if (!Array.isArray(value)) return undefined;
  const types = value.filter((v): v is (typeof GUIDE_TYPES)[number] =>
    (GUIDE_TYPES as readonly unknown[]).includes(v),
  );
  return types.length > 0 && types.length < GUIDE_TYPES.length ? [...new Set(types)] : undefined;
}

function manual(
  scope: Pick<ContractRuleCheck, "guideTypes" | "humanCheckNote">,
): ContractRuleCheck {
  return { kind: "manual", ...scope };
}

/**
 * Valida a verificação proposta pela IA contra a cláusula LITERAL. Qualquer
 * parâmetro que não esteja no texto da cláusula derruba a verificação para
 * "manual" (confirmação humana) — nunca vira regra automática inventada.
 */
export function sanitizeContractRuleCheck(
  raw: unknown,
  citationExcerpt: string,
): ContractRuleCheck {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const scope = {
    ...(cleanGuideTypes(obj.guideTypes) ? { guideTypes: cleanGuideTypes(obj.guideTypes) } : {}),
    ...(cleanNote(obj.humanCheckNote) ? { humanCheckNote: cleanNote(obj.humanCheckNote) } : {}),
  };
  const kind = obj.kind;
  if (!(CONTRACT_RULE_CHECK_KINDS as readonly unknown[]).includes(kind)) return manual(scope);
  const citationCodes = new Set(tussCodesIn(citationExcerpt));
  const codesFrom = (value: unknown): string[] =>
    Array.isArray(value)
      ? [
          ...new Set(
            value
              .map((c) => digitsOnly(String(c)).slice(0, 8))
              .filter((c) => c.length === 8 && citationCodes.has(c)),
          ),
        ]
      : [];

  switch (kind) {
    case "required_fields": {
      const requested = Array.isArray(obj.fields) ? obj.fields.map(String) : [];
      const fields = [...new Set(requested.filter((f) => AUTO_CHECKABLE.has(f)))];
      const unverifiable = requested.filter((f) => !AUTO_CHECKABLE.has(f) && CHECK_FIELD_LABELS[f]);
      const note =
        scope.humanCheckNote ??
        (unverifiable.length
          ? `Conferir na guia: ${unverifiable.map((f) => CHECK_FIELD_LABELS[f]).join(", ")}.`
          : undefined);
      const withNote = { ...scope, ...(note ? { humanCheckNote: note } : {}) };
      return fields.length > 0 ? { kind, fields, ...withNote } : manual(withNote);
    }
    case "submission_deadline": {
      const days = Number(obj.days);
      if (!Number.isInteger(days) || days < 1 || days > 730) return manual(scope);
      if (!citationMentionsInteger(citationExcerpt, days)) return manual(scope);
      return { kind, days, businessDays: obj.businessDays === true, ...scope };
    }
    case "requires_authorization": {
      const requested = Array.isArray(obj.procedureCodes) ? obj.procedureCodes : [];
      const procedureCodes = codesFrom(requested);
      // Pediu códigos específicos que não estão na cláusula: não generaliza para "todos".
      if (requested.length > 0 && procedureCodes.length === 0) return manual(scope);
      return { kind, procedureCodes, ...scope };
    }
    case "excluded_procedures": {
      const procedureCodes = codesFrom(obj.procedureCodes);
      return procedureCodes.length > 0 ? { kind, procedureCodes, ...scope } : manual(scope);
    }
    case "max_procedure_value": {
      const [procedureCode] = codesFrom([obj.procedureCode]);
      const maxValue = Number(obj.maxValue);
      if (!procedureCode || !Number.isFinite(maxValue) || maxValue <= 0) return manual(scope);
      if (!citationMentionsValue(citationExcerpt, maxValue)) return manual(scope);
      return { kind, procedureCode, maxValue: Math.round(maxValue * 100) / 100, ...scope };
    }
    default:
      return manual(scope);
  }
}

/**
 * Verificação para regra aprovada sem verificação estruturada (aprovada
 * antes desta versão): mesmas heurísticas literais da F2-S4, e o que não
 * couber fica para confirmação humana.
 */
export function deriveContractRuleCheck(
  category: string,
  description: string,
  citationExcerpt: string,
): ContractRuleCheck {
  const text = `${citationExcerpt} , ${description}`;
  const guideTypes = guideTypesFromText(text);
  const scope = guideTypes ? { guideTypes } : {};

  if (category === "prazo") {
    const days = parseAttendanceDeadlineDays(citationExcerpt);
    return days
      ? { kind: "submission_deadline", days, businessDays: false, ...scope }
      : manual(scope);
  }
  if (category === "campo_obrigatorio" && /obrigat/.test(normalizeClauseText(text))) {
    const mentioned = fieldsMentionedIn(text);
    const fields = mentioned.filter((f) => AUTO_CHECKABLE.has(f));
    const unverifiable = mentioned.filter((f) => !AUTO_CHECKABLE.has(f));
    const note = unverifiable.length
      ? `Conferir na guia: ${unverifiable.map((f) => CHECK_FIELD_LABELS[f] ?? f).join(", ")}.`
      : undefined;
    const withNote = { ...scope, ...(note ? { humanCheckNote: note } : {}) };
    return fields.length > 0 ? { kind: "required_fields", fields, ...withNote } : manual(withNote);
  }
  if (category === "pre_autorizacao") {
    const codes = tussCodesIn(citationExcerpt);
    return codes.length > 0
      ? { kind: "requires_authorization", procedureCodes: codes, ...scope }
      : manual(scope);
  }
  return manual(scope);
}

function formatBRL(value: number): string {
  return value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

const GUIDE_TYPE_SHORT: Record<string, string> = {
  guia_consulta: "consulta",
  guia_sadt: "SP/SADT",
  guia_honorario: "honorários",
};

/** Frase curta do que a auditoria confere — mostrada ao revisor e na guia. */
export function describeContractRuleCheck(check: ContractRuleCheck): string {
  const scope = check.guideTypes?.length
    ? ` (só guias de ${check.guideTypes.map((t) => GUIDE_TYPE_SHORT[t] ?? t).join(", ")})`
    : "";
  const human = check.humanCheckNote ? ` + conferência humana: ${check.humanCheckNote}` : "";
  switch (check.kind) {
    case "required_fields":
      return `Confere se estão preenchidos: ${check.fields.map((f) => CHECK_FIELD_LABELS[f] ?? f).join(", ")}${scope}${human}`;
    case "submission_deadline":
      return `Confere o prazo de ${check.days} dias${check.businessDays ? " úteis" : ""} desde a data do atendimento${scope}${human}`;
    case "requires_authorization":
      return check.procedureCodes.length
        ? `Exige senha de autorização para ${check.procedureCodes.join(", ")}${scope}${human}`
        : `Exige senha de autorização em toda guia${scope}${human}`;
    case "excluded_procedures":
      return `Recusa os procedimentos sem cobertura ${check.procedureCodes.join(", ")}${scope}${human}`;
    case "max_procedure_value":
      return `Confere se ${check.procedureCode} não passa de ${formatBRL(check.maxValue)}${scope}${human}`;
    case "manual":
      return `Conferência humana em cada guia${scope}${check.humanCheckNote ? `: ${check.humanCheckNote}` : ""}`;
  }
}
