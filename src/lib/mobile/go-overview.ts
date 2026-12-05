/**
 * MedicFlow Go — painel de faturamento no celular (lógica pura).
 *
 * Classifica cada guia TISS na etapa em que ela realmente está, soma os
 * valores e monta a previsão a receber. Regras deliberadamente conservadoras,
 * porque o número vai ser lido como "quanto vou receber":
 *
 * - Só entram valores de guias de faturamento reais (tiss_guides.total_value).
 *   Guia capturada que ainda não virou guia de faturamento não tem valor —
 *   aparece como pendência, nunca como dinheiro.
 * - "Apta para envio" = guia aprovada que ainda não saiu (sem lote ou em lote
 *   aberto). É o mesmo critério que o sistema usa para aceitar a guia no lote.
 * - Glosa identificada (não revertida) é descontada da previsão; recurso em
 *   andamento continua descontado até ser revertido. Guia com status "denied"
 *   sem lançamento de glosa é descontada pelo valor inteiro.
 * - Rascunho/em revisão fica fora da previsão: aparece à parte como potencial.
 * - O sistema ainda NÃO transmite o lote à operadora por webservice: "enviado"
 *   aqui significa XML gerado para envio (portal/arquivo). Recebimento só é
 *   afirmado quando há retorno da operadora registrado.
 */
import type {
  TissBatchStatus,
  TissDenialStatus,
  TissGuideStatus,
  TissGuideType,
  TissReturnStatus,
} from "@/lib/database.types";

export type GoGuideInput = {
  id: string;
  guide_number: number;
  guide_type: TissGuideType;
  status: TissGuideStatus;
  total_value: number;
  batch_id: string | null;
  capture_session_id: string | null;
  attendance_date: string;
  insurance_provider_id: string;
  patient_name: string;
  created_at: string;
};

export type GoBatchInput = {
  id: string;
  batch_number: string;
  competence: string;
  total_guides: number;
  total_value: number;
  status: TissBatchStatus;
  generated_at: string | null;
  closed_at: string | null;
  created_at: string;
};

export type GoExportInput = {
  batch_id: string;
  created_at: string;
  byte_length: number;
  checksum_sha256: string;
};

export type GoReturnInput = {
  id: string;
  batch_id: string;
  return_reference: string;
  status: TissReturnStatus;
  processed_at: string | null;
  created_at: string;
};

export type GoDenialInput = {
  guide_id: string;
  denied_value: number;
  status: TissDenialStatus;
  denial_reason_code: string;
  denial_reason_description: string;
};

export type GoProviderInput = { id: string; name: string };

export type GoOverviewInput = {
  guides: GoGuideInput[];
  batches: GoBatchInput[];
  exports: GoExportInput[];
  returns: GoReturnInput[];
  denials: GoDenialInput[];
  providers: GoProviderInput[];
  now?: Date;
};

export type GoGuideStage =
  "em_preparacao" | "apta_envio" | "aguardando_xml" | "enviada" | "retorno_recebido" | "glosada";

export const GO_GUIDE_STAGE_LABELS: Record<GoGuideStage, string> = {
  em_preparacao: "Em preparação",
  apta_envio: "Apta para envio",
  aguardando_xml: "Em lote fechado — falta gerar o XML",
  enviada: "XML gerado — aguardando retorno",
  retorno_recebido: "Retorno da operadora recebido",
  glosada: "Glosada",
};

export type GoGuideSummary = {
  id: string;
  guideNumber: number;
  guideType: TissGuideType;
  stage: GoGuideStage;
  status: TissGuideStatus;
  totalValue: number;
  deniedValue: number;
  expectedValue: number;
  patientLabel: string;
  providerName: string;
  attendanceDate: string;
  batchNumber: string | null;
  captureSessionId: string | null;
  denialReasons: string[];
};

export type GoBatchSummary = {
  id: string;
  batchNumber: string;
  competence: string;
  status: TissBatchStatus;
  statusLabel: string;
  totalGuides: number;
  totalValue: number;
  deniedValue: number;
  closedAt: string | null;
  xmlGeneratedAt: string | null;
  lastExport: { at: string; byteLength: number; checksumShort: string } | null;
  returns: Array<{
    reference: string;
    status: TissReturnStatus;
    statusLabel: string;
    receivedAt: string;
    processedAt: string | null;
  }>;
  /** Frase única dizendo onde o lote está, sem exagerar o que o sistema sabe. */
  deliveryNote: string;
};

export type GoForecast = {
  /** Aptas + em lote + enviadas + com retorno (sem rascunhos). */
  grossValue: number;
  /** Glosas não revertidas descontadas. */
  deniedValue: number;
  /** grossValue − deniedValue. */
  netValue: number;
  breakdown: {
    aptas: number;
    aguardandoXml: number;
    enviadas: number;
    retornoRecebido: number;
  };
  /** Guias em rascunho/revisão: fora da previsão, mostradas como potencial. */
  potentialInPreparation: number;
};

export type GoOverview = {
  generatedAt: string;
  counts: Record<GoGuideStage, number> & { total: number };
  readyToSend: { count: number; value: number };
  forecast: GoForecast;
  guides: GoGuideSummary[];
  batches: GoBatchSummary[];
  electronicSubmission: {
    enabled: false;
    note: string;
  };
};

export const GO_ELECTRONIC_SUBMISSION_NOTE =
  "O envio eletrônico direto à operadora (webservice TISS) ainda não está ativo. O lote sai como XML para ser transmitido no portal da operadora; o recebimento é confirmado quando o retorno é registrado no MedicFlow.";

const BATCH_STATUS_LABELS: Record<TissBatchStatus, string> = {
  open: "Aberto (montando)",
  closed: "Fechado — falta gerar o XML",
  exported: "XML gerado para envio",
  processed: "Processado",
};

const RETURN_STATUS_LABELS: Record<TissReturnStatus, string> = {
  received: "Recebido",
  processing: "Em processamento",
  processed: "Processado",
  failed: "Falhou",
};

/** Glosa que ainda reduz o valor a receber (revertida não reduz). */
export function denialCountsAgainstForecast(status: TissDenialStatus): boolean {
  return status !== "reversed";
}

/**
 * Nome do paciente reduzido para a tela do celular (usado em público, pode
 * ser visto por terceiros): primeiro nome + iniciais. "Maria da Silva Souza"
 * → "Maria S. S.". O nome completo continua no faturamento.
 */
export function maskPatientName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "Paciente";
  const [first, ...rest] = parts;
  const particles = new Set(["da", "de", "do", "das", "dos", "e"]);
  const initials = rest
    .filter((p) => !particles.has(p.toLowerCase()))
    .map((p) => `${p[0]!.toUpperCase()}.`);
  const firstName = first[0]!.toUpperCase() + first.slice(1).toLowerCase();
  return [firstName, ...initials].join(" ");
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function classifyGuide(
  guide: GoGuideInput,
  batch: GoBatchInput | undefined,
  hasReturn: boolean,
  deniedValue: number,
): GoGuideStage {
  if (guide.status === "denied" || (deniedValue > 0 && deniedValue >= guide.total_value)) {
    return "glosada";
  }
  if (guide.status === "draft" || guide.status === "pending_review") return "em_preparacao";
  if (guide.status === "approved" && (!batch || batch.status === "open")) return "apta_envio";
  if (!batch) {
    // "billed" sem lote não deveria existir; trata como já saída, sem retorno.
    return "enviada";
  }
  if (hasReturn || batch.status === "processed") return "retorno_recebido";
  if (batch.status === "exported") return "enviada";
  return "aguardando_xml";
}

function deliveryNote(batch: GoBatchInput, hasExport: boolean, returns: GoReturnInput[]): string {
  if (returns.length > 0) {
    const last = returns[0]!;
    return `Retorno da operadora registrado (${last.return_reference} — ${RETURN_STATUS_LABELS[last.status].toLowerCase()}).`;
  }
  switch (batch.status) {
    case "open":
      return "Lote em montagem: ainda recebe guias aprovadas e não foi enviado.";
    case "closed":
      return "Lote fechado, mas o XML ainda não foi gerado — nada foi enviado à operadora.";
    case "exported":
      return hasExport
        ? "XML gerado. Confirme a transmissão no portal da operadora; ainda não há retorno registrado."
        : "Lote marcado como exportado, sem registro do arquivo XML.";
    case "processed":
      return "Lote marcado como processado, sem retorno detalhado registrado.";
  }
}

export function buildGoOverview(input: GoOverviewInput): GoOverview {
  const now = input.now ?? new Date();
  const providerName = new Map(input.providers.map((p) => [p.id, p.name]));
  const batchById = new Map(input.batches.map((b) => [b.id, b]));

  const returnsByBatch = new Map<string, GoReturnInput[]>();
  for (const r of [...input.returns].sort((a, b) => b.created_at.localeCompare(a.created_at))) {
    const list = returnsByBatch.get(r.batch_id) ?? [];
    list.push(r);
    returnsByBatch.set(r.batch_id, list);
  }

  const lastExportByBatch = new Map<string, GoExportInput>();
  for (const e of input.exports) {
    const prev = lastExportByBatch.get(e.batch_id);
    if (!prev || e.created_at > prev.created_at) lastExportByBatch.set(e.batch_id, e);
  }

  const deniedByGuide = new Map<string, { value: number; reasons: string[] }>();
  for (const d of input.denials) {
    if (!denialCountsAgainstForecast(d.status)) continue;
    const acc = deniedByGuide.get(d.guide_id) ?? { value: 0, reasons: [] };
    acc.value += Number(d.denied_value ?? 0);
    const reason = `${d.denial_reason_code} — ${d.denial_reason_description}`.trim();
    if (!acc.reasons.includes(reason)) acc.reasons.push(reason);
    deniedByGuide.set(d.guide_id, acc);
  }

  const counts: GoOverview["counts"] = {
    total: 0,
    em_preparacao: 0,
    apta_envio: 0,
    aguardando_xml: 0,
    enviada: 0,
    retorno_recebido: 0,
    glosada: 0,
  };
  const breakdown = { aptas: 0, aguardandoXml: 0, enviadas: 0, retornoRecebido: 0 };
  let grossValue = 0;
  let deniedTotal = 0;
  let potential = 0;
  const deniedByBatch = new Map<string, number>();

  const guides: GoGuideSummary[] = input.guides.map((g) => {
    const total = round2(Number(g.total_value ?? 0));
    const batch = g.batch_id ? batchById.get(g.batch_id) : undefined;
    const denial = deniedByGuide.get(g.id);
    const rawDenied =
      g.status === "denied" ? Math.max(total, denial?.value ?? 0) : (denial?.value ?? 0);
    const denied = round2(Math.min(total, rawDenied));
    const hasReturn = Boolean(batch && (returnsByBatch.get(batch.id)?.length ?? 0) > 0);
    const stage = classifyGuide(g, batch, hasReturn, denied);

    counts.total += 1;
    counts[stage] += 1;

    let expected = 0;
    if (stage === "em_preparacao") {
      potential += total;
    } else {
      grossValue += total;
      deniedTotal += denied;
      expected = round2(total - denied);
      if (stage === "apta_envio") breakdown.aptas += total;
      else if (stage === "aguardando_xml") breakdown.aguardandoXml += total;
      else if (stage === "enviada") breakdown.enviadas += total;
      else if (stage === "retorno_recebido" || stage === "glosada")
        breakdown.retornoRecebido += total;
      if (batch && denied > 0)
        deniedByBatch.set(batch.id, (deniedByBatch.get(batch.id) ?? 0) + denied);
    }

    return {
      id: g.id,
      guideNumber: g.guide_number,
      guideType: g.guide_type,
      stage,
      status: g.status,
      totalValue: total,
      deniedValue: denied,
      expectedValue: expected,
      patientLabel: maskPatientName(g.patient_name ?? ""),
      providerName: providerName.get(g.insurance_provider_id) ?? "Convênio não identificado",
      attendanceDate: g.attendance_date,
      batchNumber: batch?.batch_number ?? null,
      captureSessionId: g.capture_session_id,
      denialReasons: denial?.reasons ?? [],
    };
  });

  const batches: GoBatchSummary[] = [...input.batches]
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map((b) => {
      const exp = lastExportByBatch.get(b.id);
      const rets = returnsByBatch.get(b.id) ?? [];
      return {
        id: b.id,
        batchNumber: b.batch_number,
        competence: b.competence,
        status: b.status,
        statusLabel: BATCH_STATUS_LABELS[b.status],
        totalGuides: b.total_guides,
        totalValue: round2(Number(b.total_value ?? 0)),
        deniedValue: round2(deniedByBatch.get(b.id) ?? 0),
        closedAt: b.closed_at,
        xmlGeneratedAt: b.generated_at,
        lastExport: exp
          ? {
              at: exp.created_at,
              byteLength: exp.byte_length,
              checksumShort: exp.checksum_sha256.slice(0, 12),
            }
          : null,
        returns: rets.map((r) => ({
          reference: r.return_reference,
          status: r.status,
          statusLabel: RETURN_STATUS_LABELS[r.status],
          receivedAt: r.created_at,
          processedAt: r.processed_at,
        })),
        deliveryNote: deliveryNote(b, Boolean(exp), rets),
      };
    });

  const order: Record<GoGuideStage, number> = {
    apta_envio: 0,
    em_preparacao: 1,
    glosada: 2,
    aguardando_xml: 3,
    enviada: 4,
    retorno_recebido: 5,
  };
  guides.sort(
    (a, b) => order[a.stage] - order[b.stage] || b.attendanceDate.localeCompare(a.attendanceDate),
  );

  return {
    generatedAt: now.toISOString(),
    counts,
    readyToSend: { count: counts.apta_envio, value: round2(breakdown.aptas) },
    forecast: {
      grossValue: round2(grossValue),
      deniedValue: round2(deniedTotal),
      netValue: round2(grossValue - deniedTotal),
      breakdown: {
        aptas: round2(breakdown.aptas),
        aguardandoXml: round2(breakdown.aguardandoXml),
        enviadas: round2(breakdown.enviadas),
        retornoRecebido: round2(breakdown.retornoRecebido),
      },
      potentialInPreparation: round2(potential),
    },
    guides,
    batches,
    electronicSubmission: { enabled: false, note: GO_ELECTRONIC_SUBMISSION_NOTE },
  };
}
