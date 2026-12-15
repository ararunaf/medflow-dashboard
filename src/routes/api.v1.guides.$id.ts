/**
 * SCP-INT-01 — GET /api/v1/guides/:id: situação da guia + parecer completo
 * (achados campo a campo, cláusulas da operadora, parecer do Field Audit
 * Agent) + faturamento (guia TISS e lote).
 */
import { createFileRoute } from "@tanstack/react-router";
import {
  authenticateScpRequest,
  isAuthFailure,
  scpApiError,
} from "@/lib/integrations/scp/scp-api-auth";
import { readScpGuide } from "@/lib/integrations/scp/scp-guide-reader";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function handleGet({
  request,
  params,
}: {
  request: Request;
  params: { id: string };
}): Promise<Response> {
  const auth = await authenticateScpRequest(request);
  if (isAuthFailure(auth)) return scpApiError(auth.status, auth.error, auth.code);
  if (!UUID_RE.test(params.id)) return scpApiError(404, "Guia não encontrada.", "not_found");
  try {
    const guide = await readScpGuide(auth.ctx, params.id);
    if (!guide) return scpApiError(404, "Guia não encontrada.", "not_found");
    return Response.json(guide);
  } catch (err) {
    console.error("[api/v1/guides/:id]", err);
    return scpApiError(500, "Falha ao ler a guia.", "internal_error");
  }
}

export const Route = createFileRoute("/api/v1/guides/$id")({
  server: { handlers: { GET: handleGet } },
});
