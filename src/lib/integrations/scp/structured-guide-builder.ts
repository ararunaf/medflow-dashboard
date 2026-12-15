/**
 * SCP-INT-01 — monta a StructuredGuide (mesmo formato que o parser de OCR
 * produz) a partir da guia digitada no SysClinicallPro.
 *
 * Usa os MESMOS templates e normalizadores do parser, para que a auditoria
 * preventiva, a inteligência contratual e o Field Audit Agent rodem sobre a
 * guia do SCP exatamente como rodam sobre uma guia fotografada.
 *
 * Regras:
 *  - campo não informado → status "missing" (a auditoria decide se é falta grave);
 *  - valor informado que o normalizador não aceita → status "partial" e o
 *    valor bruto é mantido (a auditoria aponta o formato inválido);
 *  - nada é inventado: solicitante só entra se o SCP mandou.
 *
 * Módulo puro (sem banco).
 */
import { applyNormalizer } from "@/lib/capture/parser/normalizers";
import { groupFields } from "@/lib/capture/parser/engine/field-extractor";
import { getTemplateForGuideType, type TemplateFieldDef } from "@/lib/capture/parser/templates";
import type {
  StructuredField,
  StructuredGuide,
  StructuredProcedureLine,
} from "@/lib/capture/parser/types/structured-guide";
import type { TissGuideType } from "@/lib/capture/parser/types/tiss-guide-type";
import type { ScpGuideSubmission, ScpGuideType } from "./scp-guide-submission";

export const SCP_STRUCTURED_PARSER_VERSION = "scp_structured_v1";
export const SCP_OCR_PROVIDER = "sysclinicallpro";

const GUIDE_TYPE_MAP: Record<ScpGuideType, TissGuideType> = {
  consulta: "guia_consulta",
  sadt: "guia_sadt",
  honorario_individual: "guia_honorario",
};

/** "12345" + "CE" → "12345/CE" (formato que normalizeCrm entende). */
function crmWithUf(crm: string | null | undefined, uf: string | null | undefined): string | null {
  if (!crm) return null;
  const digits = crm.replace(/\D/g, "");
  if (!digits) return crm;
  return uf ? `${digits}/${uf.toUpperCase()}` : digits;
}

/** 150 → "150,00" (normalizeCurrency espera o formato brasileiro). */
function brMoney(v: number): string {
  return v.toFixed(2).replace(".", ",");
}

function totalValue(s: ScpGuideSubmission): number | null {
  const priced = s.procedures.filter((p) => p.unit_value !== null);
  if (priced.length === 0) return null;
  return priced.reduce((sum, p) => sum + (p.unit_value ?? 0) * p.quantity, 0);
}

/** Valor bruto de cada campo do template, a partir da guia do SCP. */
export function scpRawFieldValues(s: ScpGuideSubmission): Record<string, string | null> {
  const t = s.tiss;
  const firstProc = s.procedures[0] ?? null;
  const total = totalValue(s);
  return {
    beneficiary_name: s.patient.name,
    beneficiary_card_number: s.patient.card_number,
    beneficiary_cpf: s.patient.cpf,
    beneficiary_cns: s.patient.cns,
    operator_ans_code: s.insurance.ans_code,
    operator_name: s.insurance.name,
    provider_cnpj: t?.contracted?.cnpj ?? null,
    provider_name: t?.contracted?.name ?? null,
    attendance_date: s.attendance_date,
    execution_date: firstProc?.execution_date ?? s.attendance_date,
    authorization_password: t?.authorization_password ?? null,
    guide_number: t?.guide_number_provider ?? null,
    parent_guide_number: t?.parent_guide_number ?? null,
    executing_crm: crmWithUf(s.professional.crm, s.professional.crm_uf),
    executing_name: s.professional.name,
    requesting_crm: crmWithUf(t?.requesting?.crm, t?.requesting?.crm_uf),
    requesting_name: t?.requesting?.name ?? null,
    clinical_indication: t?.clinical_indication ?? null,
    cid_code: t?.cid ?? null,
    procedure_code: firstProc?.tuss_code ?? null,
    total_value: total === null ? null : brMoney(total),
    observations: s.notes,
    participation_degree: null,
  };
}

function buildField(
  def: Pick<TemplateFieldDef, "code" | "label" | "group" | "normalizer">,
  raw: string | null,
): StructuredField {
  if (!raw) {
    return {
      code: def.code,
      label: def.label,
      group: def.group,
      value: null,
      rawValue: null,
      confidence: 0,
      position: null,
      ocrOrigin: null,
      status: "missing",
      normalized: false,
    };
  }
  const norm = applyNormalizer(def.normalizer, raw);
  return {
    code: def.code,
    label: def.label,
    group: def.group,
    value: norm.value ?? raw,
    rawValue: raw,
    // Dado digitado (não lido de imagem): 1 = certeza de leitura; a auditoria
    // continua julgando o conteúdo.
    confidence: norm.value === null ? 0.5 : 1,
    position: null,
    ocrOrigin: { provider: SCP_OCR_PROVIDER, lineConfidence: 1 },
    status: norm.value === null ? "partial" : "found",
    normalized: norm.normalized,
  };
}

function buildProcedureLines(s: ScpGuideSubmission): StructuredProcedureLine[] {
  return s.procedures.map((p, i) => {
    const fields: Record<string, StructuredField> = {
      procedure_code: buildField(
        {
          code: "procedure_code",
          label: "Código TUSS",
          group: "procedimentos",
          normalizer: "tuss",
        },
        p.tuss_code,
      ),
      execution_date: buildField(
        {
          code: "execution_date",
          label: "Data Execução",
          group: "procedimentos",
          normalizer: "date",
        },
        p.execution_date ?? s.attendance_date,
      ),
    };
    if (p.unit_value !== null) {
      fields.total_value = buildField(
        { code: "total_value", label: "Valor", group: "procedimentos", normalizer: "currency" },
        brMoney(p.unit_value * p.quantity),
      );
    }
    const confs = Object.values(fields).map((f) => f.confidence);
    return {
      lineNumber: i + 1,
      fields,
      confidence: confs.reduce((a, b) => a + b, 0) / confs.length,
    };
  });
}

export function buildStructuredGuideFromScp(
  s: ScpGuideSubmission,
  options: { sessionId?: string } = {},
): StructuredGuide {
  const start = Date.now();
  const guideType = GUIDE_TYPE_MAP[s.guide_type];
  const template = getTemplateForGuideType(guideType);
  const raw = scpRawFieldValues(s);

  const fields: Record<string, StructuredField> = {};
  for (const def of template?.fields ?? []) {
    fields[def.code] = buildField(def, raw[def.code] ?? null);
  }

  const all = Object.values(fields);
  const found = all.filter((f) => f.status === "found").length;
  const missing = all.filter((f) => f.status === "missing").length;
  const partial = all.filter((f) => f.status === "partial").length;
  const filled = all.filter((f) => f.status !== "missing");
  const overallConfidence = filled.length
    ? filled.reduce((sum, f) => sum + f.confidence, 0) / filled.length
    : 0;

  return {
    version: "structured_guide_v1",
    guideType,
    classification: {
      guideType,
      confidence: 1,
      method: "structured_ingest",
      alternativeTypes: [],
    },
    groups: groupFields(fields),
    fields,
    procedures: buildProcedureLines(s),
    metadata: {
      sessionId: options.sessionId,
      pageCount: 0,
      parserVersion: SCP_STRUCTURED_PARSER_VERSION,
      parserDurationMs: Date.now() - start,
      ocrProvider: SCP_OCR_PROVIDER,
      ocrAverageConfidence: 1,
      overallConfidence,
      fieldsFound: found,
      fieldsMissing: missing,
      fieldsPartial: partial,
      fieldsDuplicate: 0,
      fieldsOutOfPosition: 0,
    },
  };
}
