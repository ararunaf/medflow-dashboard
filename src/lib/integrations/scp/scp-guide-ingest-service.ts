/**
 * SCP-INT-01 — entrada de guia do SysClinicallPro no pipeline de captura.
 *
 * Duas rotas, conforme o que o SCP mandou:
 *  - com procedimentos (guia digitada): grava a StructuredGuide montada dos
 *    campos e enfileira o modo "structured" — auditoria preventiva campo a
 *    campo → regras contratuais da operadora → risco → Field Audit Agent.
 *    Um anexo (foto da guia), se vier, fica guardado como documento para o
 *    revisor ver, mas não é relido por OCR.
 *  - só com anexo (guia fotografada): mesmo caminho de uma foto enviada no
 *    MedicFlow — OCR → parser → auditoria (modo "full").
 *
 * Idempotência: Idempotency-Key vira capture_sessions.correlation_id
 * (índice único por tenant em sessões api_ingest). Reenvio devolve a sessão
 * já criada, sem repetir o efeito.
 */
import { createHash } from "node:crypto";
import type { Json, JsonObject } from "@/lib/database.types";
import type { ServiceCtx } from "@/lib/services/operations/types";
import type { CaptureSessionStatus } from "@/lib/capture/types";
import {
  createCaptureSession,
  getCaptureSession,
  mergeCaptureSessionMetadata,
  transitionCaptureSession,
  uploadCaptureDocument,
} from "@/lib/capture/infrastructure/capture-session-store";
import { appendCaptureEvent, buildCaptureEvent } from "@/lib/capture/infrastructure/capture-events";
import { enqueueCapturePipelineJob } from "@/lib/capture/infrastructure/capture-pipeline-queue";
import {
  buildStructuredGuideSummaryFromResult,
  persistStructuredGuide,
} from "@/lib/capture/parser/infrastructure/parser-storage";
import type { ScpAttachment, ScpGuideSubmission } from "./scp-guide-submission";
import { buildStructuredGuideFromScp } from "./structured-guide-builder";

export type ScpIngestResult = { sessionId: string; created: boolean; mode: "structured" | "full" };

/** Só baixa anexo do Storage do Supabase (URL assinada do SCP) — evita SSRF. */
export function isAllowedAttachmentUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return (
      u.protocol === "https:" &&
      /\.supabase\.co$/i.test(u.hostname) &&
      u.pathname.startsWith("/storage/v1/object/sign/")
    );
  } catch {
    return false;
  }
}

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

function mimeFromName(name: string, header: string | null): string {
  const h = (header ?? "").split(";")[0]!.trim().toLowerCase();
  if (h && h !== "application/octet-stream") return h;
  const ext = name.toLowerCase().split(".").pop();
  if (ext === "pdf") return "application/pdf";
  if (ext === "png") return "image/png";
  if (ext === "heic") return "image/heic";
  return "image/jpeg";
}

async function downloadAttachment(
  a: ScpAttachment,
  fetchImpl: typeof fetch,
): Promise<{ bytes: Uint8Array; mimeType: string; filename: string }> {
  if (!isAllowedAttachmentUrl(a.url)) throw new Error("Anexo fora do Storage permitido.");
  const res = await fetchImpl(a.url, { redirect: "error", signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`Falha ao baixar anexo (${res.status}).`);
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.length === 0 || buf.length > MAX_ATTACHMENT_BYTES)
    throw new Error("Anexo vazio ou maior que 10 MB.");
  return {
    bytes: buf,
    mimeType: mimeFromName(a.file_name, res.headers.get("content-type")),
    filename: a.file_name,
  };
}

async function findExisting(ctx: ServiceCtx, correlationId: string): Promise<string | null> {
  const { data, error } = await ctx.client
    .from("capture_sessions")
    .select("id")
    .eq("tenant_id", ctx.tenantId)
    .eq("channel", "api_ingest")
    .eq("correlation_id", correlationId)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throw error;
  return (data as { id: string } | null)?.id ?? null;
}

/** Leva a sessão até `target` passo a passo (a máquina de estados só avança +1). */
async function advanceTo(
  ctx: ServiceCtx,
  sessionId: string,
  target: CaptureSessionStatus,
): Promise<void> {
  const order: CaptureSessionStatus[] = [
    "CREATED",
    "UPLOADED",
    "PREPROCESSING",
    "OCR_PENDING",
    "OCR_COMPLETED",
    "PARSING",
  ];
  const current = (await getCaptureSession(ctx, sessionId)).status;
  let i = order.indexOf(current);
  const t = order.indexOf(target);
  if (i < 0 || t < 0) return;
  while (i < t) {
    i++;
    await transitionCaptureSession(ctx, sessionId, order[i]!, "scp_structured_ingest");
  }
}

export async function ingestScpGuide(
  ctx: ServiceCtx,
  submission: ScpGuideSubmission,
  options: {
    idempotencyKey: string;
    externalOrganizationId: string | null;
    fetchImpl?: typeof fetch;
  },
): Promise<ScpIngestResult> {
  const correlationId = `scp:${options.idempotencyKey}`.slice(0, 200);
  const structured = submission.procedures.length > 0;
  const mode = structured ? "structured" : "full";

  const existing = await findExisting(ctx, correlationId);
  if (existing) return { sessionId: existing, created: false, mode };

  // Metadados da integração (sem anexos/URLs assinadas).
  const integration: JsonObject = {
    source: "sysclinicallpro",
    externalOrganizationId: options.externalOrganizationId,
    externalRef: submission.external_ref,
    submittedByUserId: submission.submitted_by.user_id,
    guideType: submission.guide_type,
    attendanceDate: submission.attendance_date,
    insurance: submission.insurance as unknown as Json,
    professional: {
      crm: submission.professional.crm,
      crmUf: submission.professional.crm_uf,
      name: submission.professional.name,
      externalProfessionalRef: submission.professional.external_professional_ref,
    },
    procedureCount: submission.procedures.length,
    attachmentCount: submission.attachments.length,
  };

  let session;
  try {
    session = await createCaptureSession(ctx, {
      channel: "api_ingest",
      correlationId,
      metadata: { integration },
    });
  } catch (err) {
    // Corrida entre dois envios com a mesma chave: o índice único decide.
    const again = await findExisting(ctx, correlationId);
    if (again) return { sessionId: again, created: false, mode };
    throw err;
  }
  const sessionId = session.id;

  // Anexo (opcional no modo estruturado; obrigatório no modo foto).
  const attachment = submission.attachments[0];
  if (attachment) {
    try {
      const file = await downloadAttachment(attachment, options.fetchImpl ?? fetch);
      await uploadCaptureDocument(ctx, {
        sessionId,
        filename: file.filename,
        mimeType: file.mimeType,
        byteLength: file.bytes.length,
        checksumSha256: createHash("sha256").update(file.bytes).digest("hex"),
        fileBytes: file.bytes,
      });
    } catch (err) {
      if (!structured) throw err; // sem anexo não há o que auditar no modo foto
      await mergeCaptureSessionMetadata(ctx, sessionId, {
        integrationAttachmentError: err instanceof Error ? err.message : String(err),
      });
    }
  }

  if (!structured) {
    await enqueueCapturePipelineJob(ctx, sessionId, "full");
    return { sessionId, created: true, mode };
  }

  await advanceTo(ctx, sessionId, "PARSING");
  const guide = buildStructuredGuideFromScp(submission, { sessionId });
  const { storagePath } = await persistStructuredGuide(ctx, sessionId, guide);
  const current = await getCaptureSession(ctx, sessionId);
  let metadata: JsonObject = {
    ...(current.metadata as JsonObject),
    capturePhase: "parser_completed",
    ocr: { status: "skipped", reason: "structured_ingest" },
    parser: buildStructuredGuideSummaryFromResult(guide, storagePath) as unknown as Json,
    structuredGuidePreview: {
      guideType: guide.guideType,
      fieldsFound: guide.metadata.fieldsFound,
      fieldsMissing: guide.metadata.fieldsMissing,
    },
  };
  metadata = appendCaptureEvent(
    metadata,
    buildCaptureEvent("parser_finished", sessionId, {
      guideType: guide.guideType,
      source: "sysclinicallpro",
      fieldsFound: guide.metadata.fieldsFound,
      fieldsMissing: guide.metadata.fieldsMissing,
      fieldsPartial: guide.metadata.fieldsPartial,
      storagePath,
    }),
  ) as JsonObject;
  const { error } = await ctx.client
    .from("capture_sessions")
    .update({ metadata: metadata as Json, updated_by: ctx.actorProfileId })
    .eq("tenant_id", ctx.tenantId)
    .eq("id", sessionId);
  if (error) throw error;

  await enqueueCapturePipelineJob(ctx, sessionId, "structured");
  return { sessionId, created: true, mode };
}
