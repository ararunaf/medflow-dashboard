/**
 * SCP-INT-01 — guia enviada pelo SysClinicallPro (POST /api/v1/guides).
 *
 * Contrato v1 (docs/integrations/MEDICFLOW_CONTRACT.md no repositório do
 * SysClinicallPro) + bloco opcional `tiss` (v1.1) com os campos completos
 * da guia, necessários para a auditoria campo a campo.
 *
 * Módulo puro: validação do corpo da requisição, sem banco.
 */

export const SCP_GUIDE_TYPES = ["consulta", "sadt", "honorario_individual"] as const;
export type ScpGuideType = (typeof SCP_GUIDE_TYPES)[number];

export type ScpProfessionalRef = {
  crm: string;
  crm_uf: string | null;
  name: string | null;
  email: string | null;
  specialty: string | null;
  cbo: string | null;
  external_professional_ref: string | null;
};

export type ScpProcedure = {
  tuss_code: string;
  quantity: number;
  description: string | null;
  table: string | null;
  execution_date: string | null;
  unit_value: number | null;
};

export type ScpAttachment = { file_name: string; url: string; expires_in: number | null };

export type ScpTissBlock = {
  guide_number_provider: string | null;
  guide_number_operator: string | null;
  parent_guide_number: string | null;
  authorization_password: string | null;
  authorization_date: string | null;
  password_valid_until: string | null;
  consultation_type: string | null;
  attendance_character: string | null;
  attendance_type: string | null;
  accident_indication: string | null;
  clinical_indication: string | null;
  cid: string | null;
  request_date: string | null;
  newborn: boolean | null;
  requesting: { name: string | null; crm: string | null; crm_uf: string | null } | null;
  contracted: {
    name: string | null;
    cnpj: string | null;
    cnes: string | null;
    operator_code: string | null;
  } | null;
};

export type ScpGuideSubmission = {
  guide_type: ScpGuideType;
  attendance_date: string;
  insurance: { ans_code: string | null; name: string | null };
  patient: {
    name: string;
    card_number: string | null;
    card_valid_until: string | null;
    cns: string | null;
    cpf: string | null;
  };
  professional: ScpProfessionalRef;
  procedures: ScpProcedure[];
  attachments: ScpAttachment[];
  external_ref: string | null;
  notes: string | null;
  submitted_by: { user_id: string | null; source: string };
  tiss: ScpTissBlock | null;
};

export type SubmissionValidation =
  { ok: true; value: ScpGuideSubmission } | { ok: false; error: string; code: string };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function str(v: unknown, max = 300): string | null {
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t ? t.slice(0, max) : null;
}

function date(v: unknown): string | null {
  const s = str(v, 10);
  return s && DATE_RE.test(s) ? s : null;
}

function num(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() && Number.isFinite(Number(v))) return Number(v);
  return null;
}

function obj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function invalid(error: string, code = "validation_failed"): SubmissionValidation {
  return { ok: false, error, code };
}

export function parseScpGuideSubmission(body: unknown): SubmissionValidation {
  const b = obj(body);
  if (!b) return invalid("Corpo da requisição deve ser um objeto JSON.");

  const guideType = str(b.guide_type, 40);
  if (!guideType || !(SCP_GUIDE_TYPES as readonly string[]).includes(guideType)) {
    return invalid("guide_type deve ser consulta, sadt ou honorario_individual.");
  }
  const attendanceDate = date(b.attendance_date);
  if (!attendanceDate) return invalid("attendance_date inválida (AAAA-MM-DD).");

  const ins = obj(b.insurance) ?? {};
  const insurance = { ans_code: str(ins.ans_code, 20), name: str(ins.name, 200) };
  if (!insurance.ans_code && !insurance.name) return invalid("Convênio obrigatório.");

  const p = obj(b.patient) ?? {};
  const patientName = str(p.name, 200);
  if (!patientName) return invalid("Nome do paciente obrigatório.");

  const pr = obj(b.professional) ?? {};
  const crm = str(pr.crm, 20);
  if (!crm) return invalid("CRM do profissional obrigatório.", "professional_not_found");

  const procedures: ScpProcedure[] = [];
  for (const raw of Array.isArray(b.procedures) ? b.procedures.slice(0, 50) : []) {
    const r = obj(raw);
    const tuss = r ? str(r.tuss_code, 20) : null;
    if (!r || !tuss) continue;
    procedures.push({
      tuss_code: tuss,
      quantity: Math.max(1, Math.floor(num(r.quantity) ?? 1)),
      description: str(r.description, 300),
      table: str(r.table, 4),
      execution_date: date(r.execution_date),
      unit_value: num(r.unit_value),
    });
  }

  const attachments: ScpAttachment[] = [];
  for (const raw of Array.isArray(b.attachments) ? b.attachments.slice(0, 10) : []) {
    const r = obj(raw);
    const url = r ? str(r.url, 2000) : null;
    if (!r || !url || !url.startsWith("https://")) continue;
    attachments.push({
      file_name: str(r.file_name, 200) ?? "guia",
      url,
      expires_in: num(r.expires_in),
    });
  }

  if (procedures.length === 0 && attachments.length === 0) {
    return invalid("Informe procedimentos (TUSS) ou anexe a guia digitalizada.");
  }

  const sb = obj(b.submitted_by) ?? {};
  const t = obj(b.tiss);
  const req = t ? obj(t.requesting) : null;
  const con = t ? obj(t.contracted) : null;
  const tiss: ScpTissBlock | null = t
    ? {
        guide_number_provider: str(t.guide_number_provider, 30),
        guide_number_operator: str(t.guide_number_operator, 30),
        parent_guide_number: str(t.parent_guide_number, 30),
        authorization_password: str(t.authorization_password, 30),
        authorization_date: date(t.authorization_date),
        password_valid_until: date(t.password_valid_until),
        consultation_type: str(t.consultation_type, 2),
        attendance_character: str(t.attendance_character, 2),
        attendance_type: str(t.attendance_type, 2),
        accident_indication: str(t.accident_indication, 2),
        clinical_indication: str(t.clinical_indication, 500),
        cid: str(t.cid, 10),
        request_date: date(t.request_date),
        newborn: typeof t.newborn === "boolean" ? t.newborn : null,
        requesting: req
          ? { name: str(req.name, 200), crm: str(req.crm, 20), crm_uf: str(req.crm_uf, 2) }
          : null,
        contracted: con
          ? {
              name: str(con.name, 200),
              cnpj: str(con.cnpj, 20),
              cnes: str(con.cnes, 10),
              operator_code: str(con.operator_code, 20),
            }
          : null,
      }
    : null;

  return {
    ok: true,
    value: {
      guide_type: guideType as ScpGuideType,
      attendance_date: attendanceDate,
      insurance,
      patient: {
        name: patientName,
        card_number: str(p.card_number, 30),
        card_valid_until: date(p.card_valid_until),
        cns: str(p.cns, 20),
        cpf: str(p.cpf, 20),
      },
      professional: {
        crm,
        crm_uf: str(pr.crm_uf, 2)?.toUpperCase() ?? null,
        name: str(pr.name, 200),
        email: str(pr.email, 200),
        specialty: str(pr.specialty, 100),
        cbo: str(pr.cbo, 10),
        external_professional_ref: str(pr.external_professional_ref, 64),
      },
      procedures,
      attachments,
      external_ref: str(b.external_ref, 100),
      notes: str(b.notes, 2000),
      submitted_by: {
        user_id: str(sb.user_id, 64),
        source: str(sb.source, 40) ?? "sysclinicallpro",
      },
      tiss,
    },
  };
}
