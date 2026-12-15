/**
 * SCP-INT-01 — guias do SysClinicallPro.
 *   GET  /api/v1/guides  lista (filtros professional_crm, status, from, to)
 *   POST /api/v1/guides  envia guia para auditoria (Idempotency-Key obrigatória)
 * Contrato: docs/integrations/MEDICFLOW_CONTRACT.md (repositório do SCP).
 */
import { createFileRoute } from "@tanstack/react-router";
import {
  authenticateScpRequest,
  isAuthFailure,
  scpApiError,
} from "@/lib/integrations/scp/scp-api-auth";
import { parseScpGuideSubmission } from "@/lib/integrations/scp/scp-guide-submission";
import { ingestScpGuide } from "@/lib/integrations/scp/scp-guide-ingest-service";
import { listScpGuides, readScpGuide } from "@/lib/integrations/scp/scp-guide-reader";

const IDEMPOTENCY_RE = /^[A-Za-z0-9:._-]{8,150}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

async function handleList({ request }: { request: Request }): Promise<Response> {
  const auth = await authenticateScpRequest(request);
  if (isAuthFailure(auth)) return scpApiError(auth.status, auth.error, auth.code);
  const url = new URL(request.url);
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  try {
    const guides = await listScpGuides(auth.ctx, {
      professionalCrm: url.searchParams.get("professional_crm")?.replace(/\D/g, "") || null,
      status: url.searchParams.get("status"),
      from: from && DATE_RE.test(from) ? from : null,
      to: to && DATE_RE.test(to) ? to : null,
    });
    return Response.json({ guides });
  } catch (err) {
    console.error("[api/v1/guides] list", err);
    return scpApiError(500, "Falha ao listar guias.", "internal_error");
  }
}

async function handleSubmit({ request }: { request: Request }): Promise<Response> {
  const auth = await authenticateScpRequest(request);
  if (isAuthFailure(auth)) return scpApiError(auth.status, auth.error, auth.code);

  const idem = request.headers.get("idempotency-key")?.trim() ?? "";
  if (!IDEMPOTENCY_RE.test(idem)) {
    return scpApiError(400, "Idempotency-Key obrigatória (8–150 caracteres).", "validation_failed");
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return scpApiError(400, "JSON inválido.", "validation_failed");
  }
  const parsed = parseScpGuideSubmission(body);
  if (!parsed.ok)
    return scpApiError(
      parsed.code === "professional_not_found" ? 422 : 400,
      parsed.error,
      parsed.code,
    );

  try {
    const result = await ingestScpGuide(auth.ctx, parsed.value, {
      idempotencyKey: idem,
      externalOrganizationId: auth.externalOrganizationId,
    });
    const guide = await readScpGuide(auth.ctx, result.sessionId);
    return Response.json(
      { id: result.sessionId, status: "received", mode: result.mode, guide },
      { status: result.created ? 201 : 200 },
    );
  } catch (err) {
    console.error("[api/v1/guides] submit", err);
    const message = err instanceof Error ? err.message : "Falha ao receber a guia.";
    return scpApiError(502, message.slice(0, 300), "ingest_failed");
  }
}

export const Route = createFileRoute("/api/v1/guides")({
  server: { handlers: { GET: handleList, POST: handleSubmit } },
});
