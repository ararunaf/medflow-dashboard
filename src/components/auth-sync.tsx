import { useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { teardownOperationalRealtime } from "@/hooks/use-operational-realtime";
import { isPublicPath } from "@/lib/auth/route-guard";
import { isUserSigningOut } from "@/lib/auth/sign-out";
import { redirectToLoginWithReason } from "@/lib/errors/auth-actions";
import { reportSessionAuditFn } from "@/lib/security/session-audit-server";
import { getBrowserSupabase } from "@/lib/supabase/browser";
import { getSupabasePublicConfig } from "@/lib/supabase/config";

export function AuthSync() {
  const router = useRouter();

  useEffect(() => {
    if (!getSupabasePublicConfig()) return;

    const supabase = getBrowserSupabase();
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      // Nas telas de /login o próprio formulário conduz o fluxo: faz signIn,
      // valida a instituição (signOut se não bater) e navega para "/". Reagir
      // aqui atrapalhava:
      //  - SIGNED_IN → invalidate() reavaliava /login, o guard redirecionava
      //    para "/" em paralelo ao navigate do formulário; as duas navegações
      //    se cruzavam, a rota ficava presa e o roteador lançava `undefined`
      //    (tela branca intermitente após o login);
      //  - SIGNED_OUT do tenant_mismatch virava "Sessão expirada", escondendo
      //    o aviso "Este usuário não pertence à instituição selecionada".
      // Vale também para o login do MedicFlow Go (/m/entrar).
      if (isPublicPath(window.location.pathname)) {
        return;
      }
      // Saída pedida pela própria pessoa (botão Sair): não é "sessão expirada";
      // quem clicou já está sendo levado ao login.
      if (isUserSigningOut()) {
        return;
      }

      void router.invalidate();

      const lostSession =
        event === "SIGNED_OUT" ||
        (event === "TOKEN_REFRESHED" && !session) ||
        (event as string) === "USER_DELETED";

      const invalidToken =
        (event as string) === "TOKEN_REFRESH_FAILED" ||
        (typeof event === "string" && /invalid/i.test(event) && !session);

      if (lostSession || invalidToken) {
        teardownOperationalRealtime();
        const reason = invalidToken ? "invalid_token" : "session_expired";
        const eventType = invalidToken ? "token_refresh_failed" : "session_expired";
        void reportSessionAuditFn({ data: { eventType, reason } }).catch(() => undefined);
        void redirectToLoginWithReason(reason);
      }
    });

    return () => subscription.unsubscribe();
  }, [router]);

  return null;
}
