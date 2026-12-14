import { createFileRoute } from "@tanstack/react-router";
import { LoginScreen } from "@/components/auth/login-screen";
import { safeGoNext } from "@/lib/auth/route-guard";
import { parseLoginReason } from "@/lib/errors/auth-actions";
import type { AppErrorKind } from "@/lib/errors/types";
import { GO_BRANDING } from "@/lib/assets";

/**
 * Login do MedicFlow Go. Rota "m_" = fora do layout /m (sem barra inferior do
 * app, que exige sessão), mas dentro do escopo /m do PWA instalado: o app
 * continua em tela cheia ao pedir login e recebe o manifesto do Go.
 */
export const Route = createFileRoute("/m_/entrar")({
  validateSearch: (search: Record<string, unknown>): { reason?: AppErrorKind; next?: string } => {
    const reason = parseLoginReason(search);
    const next = safeGoNext(search.next);
    return {
      ...(reason ? { reason } : {}),
      ...(next !== "/m" ? { next } : {}),
    };
  },
  head: () => ({
    meta: [
      { title: `Entrar — ${GO_BRANDING.name}` },
      {
        name: "description",
        content: "Entre no MedicFlow Go para fotografar e acompanhar suas guias TISS.",
      },
    ],
  }),
  component: GoLoginPage,
});

function GoLoginPage() {
  const { reason, next } = Route.useSearch();
  return <LoginScreen variant="go" reason={reason} next={next} />;
}
