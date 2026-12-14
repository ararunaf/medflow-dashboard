/**
 * Sair da conta — usado pela sidebar do painel, pelo perfil e pelo MedicFlow Go.
 *
 * - "local": sai só deste navegador/aparelho; outras abas e aparelhos do
 *   usuário continuam logados.
 * - Navegação completa (não SPA): descarta caches do React Query e estado em
 *   memória com dados de pacientes antes da próxima pessoa usar o aparelho.
 */
import { teardownOperationalRealtime } from "@/hooks/use-operational-realtime";
import { GO_LOGIN_PATH } from "@/lib/auth/route-guard";
import { getBrowserSupabase } from "@/lib/supabase/browser";
import { getSupabasePublicConfig } from "@/lib/supabase/config";

let signingOut = false;

/** true durante um Sair pedido pela pessoa — o AuthSync não o trata como sessão expirada. */
export function isUserSigningOut(): boolean {
  return signingOut;
}

export async function signOutCurrentDevice(target: "panel" | "go" = "panel"): Promise<void> {
  signingOut = true;
  teardownOperationalRealtime();
  try {
    if (getSupabasePublicConfig()) {
      await getBrowserSupabase().auth.signOut({ scope: "local" });
    }
  } catch {
    // sem config ou rede: segue para o login mesmo assim
  }
  window.location.assign(target === "go" ? GO_LOGIN_PATH : "/login");
}
