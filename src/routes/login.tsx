import { createFileRoute } from "@tanstack/react-router";
import { LoginScreen } from "@/components/auth/login-screen";
import { parseLoginReason } from "@/lib/errors/auth-actions";
import type { AppErrorKind } from "@/lib/errors/types";
import { brandPageTitle } from "@/lib/assets";

export const Route = createFileRoute("/login")({
  // Sem motivo, a chave fica fora: `{ reason: null }` fazia o router reescrever a
  // URL para /login?reason=null (redirect 307 em todo acesso ao login).
  validateSearch: (search: Record<string, unknown>): { reason?: AppErrorKind } => {
    const reason = parseLoginReason(search);
    return reason ? { reason } : {};
  },
  head: () => ({
    meta: [
      { title: brandPageTitle("Entrar") },
      { name: "description", content: "Acesse sua operação hospitalar inteligente." },
    ],
  }),
  component: LoginPage,
});

function LoginPage() {
  const { reason } = Route.useSearch();
  return <LoginScreen variant="panel" reason={reason} />;
}
