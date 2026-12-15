/**
 * SCP-INT-01 — GET /api/v1/health: valida token + tenant (botão "Testar
 * conexão" da integração MedicFlow no SysClinicallPro).
 */
import { createFileRoute } from "@tanstack/react-router";
import {
  authenticateScpRequest,
  isAuthFailure,
  scpApiError,
} from "@/lib/integrations/scp/scp-api-auth";

async function handleHealth({ request }: { request: Request }): Promise<Response> {
  const auth = await authenticateScpRequest(request);
  if (isAuthFailure(auth)) return scpApiError(auth.status, auth.error, auth.code);
  return Response.json({
    status: "ok",
    tenant: { id: auth.tenantId, name: auth.tenantName },
    capabilities: { guides: true, shifts: false },
  });
}

export const Route = createFileRoute("/api/v1/health")({
  server: { handlers: { GET: handleHealth } },
});
