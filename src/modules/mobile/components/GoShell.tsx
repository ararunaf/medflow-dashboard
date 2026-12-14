/**
 * Casco do MedicFlow Go: barra superior, conteúdo e navegação inferior
 * pensada para o polegar (botão central = fotografar guia). Respeita as áreas
 * seguras do iPhone (notch/home indicator) quando instalado na tela inicial.
 */
import { useEffect, useState, type ReactNode } from "react";
import { Link, useRouteContext, useRouterState } from "@tanstack/react-router";
import { BookOpenCheck, Camera, FileStack, Home, LogOut, Monitor, Send } from "lucide-react";
import { GO_BRANDING, defaultLogoUrl } from "@/lib/assets";
import { signOutCurrentDevice } from "@/lib/auth/sign-out";
import { rememberGoApp } from "@/lib/mobile/go-preference";
import { GoInstallHint } from "./GoInstallHint";

function useRegisterGoServiceWorker() {
  useEffect(() => {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    if (import.meta.env.DEV) return;
    navigator.serviceWorker.register("/go-sw.js", { scope: "/m" }).catch(() => {
      /* sem SW o app funciona igual, só não fica instalável em alguns Androids */
    });
  }, []);
}

export function GoShell({ children }: { children: ReactNode }) {
  const { auth } = useRouteContext({ from: "__root__" });
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  useRegisterGoServiceWorker();
  useEffect(() => rememberGoApp(), []);

  const firstName = auth.profile?.full_name?.trim().split(/\s+/)[0] ?? null;
  const [signingOut, setSigningOut] = useState(false);

  return (
    <div className="min-h-[100dvh] bg-muted/30 text-foreground">
      <header
        className="sticky top-0 z-30 border-b border-border bg-background/95 backdrop-blur"
        style={{ paddingTop: "env(safe-area-inset-top)" }}
      >
        <div className="mx-auto flex h-14 max-w-xl items-center gap-3 px-4">
          <img src={defaultLogoUrl} alt="" className="h-8 w-8 rounded-md object-contain" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold leading-tight">{GO_BRANDING.name}</p>
            <p className="truncate text-xs text-muted-foreground">
              {firstName ? `Olá, ${firstName}` : "Guias TISS no celular"}
            </p>
          </div>
          <a
            href="/"
            className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium text-muted-foreground hover:bg-accent"
            title="Abrir o painel completo do MedicFlow"
          >
            <Monitor className="h-4 w-4" aria-hidden />
            Painel
          </a>
          <button
            type="button"
            disabled={signingOut}
            onClick={() => {
              setSigningOut(true);
              void signOutCurrentDevice("go");
            }}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium text-muted-foreground hover:bg-accent disabled:opacity-60"
            title="Sair da conta neste aparelho"
            data-testid="go-sign-out"
          >
            <LogOut className="h-4 w-4" aria-hidden />
            {signingOut ? "Saindo…" : "Sair"}
          </button>
        </div>
      </header>

      <main
        className="mx-auto max-w-xl px-4 pt-4"
        style={{ paddingBottom: "calc(6rem + env(safe-area-inset-bottom))" }}
      >
        <GoInstallHint />
        {children}
      </main>

      <GoBottomNav pathname={pathname} />
    </div>
  );
}

const NAV = [
  { to: "/m", label: "Início", icon: Home, exact: true },
  { to: "/m/guias", label: "Guias", icon: FileStack, exact: false },
  { to: "/m/envios", label: "Envios", icon: Send, exact: false },
  { to: "/m/contratos", label: "Contratos", icon: BookOpenCheck, exact: false },
] as const;

function GoBottomNav({ pathname }: { pathname: string }) {
  const isActive = (to: string, exact: boolean) =>
    exact ? pathname === to || pathname === `${to}/` : pathname.startsWith(to);
  const [home, guides, sends, contracts] = NAV;
  const item = (n: (typeof NAV)[number]) => {
    const active =
      isActive(n.to, n.exact) ||
      (n.to === "/m/guias" && pathname.startsWith("/m/guia/")) ||
      (n.to === "/m/contratos" && pathname.startsWith("/m/contrato/"));
    const Icon = n.icon;
    return (
      <Link
        key={n.to}
        to={n.to}
        className={`flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px] font-medium ${
          active ? "text-primary" : "text-muted-foreground"
        }`}
        aria-current={active ? "page" : undefined}
      >
        <Icon className="h-5 w-5" aria-hidden />
        {n.label}
      </Link>
    );
  };

  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background/95 backdrop-blur"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      aria-label="Navegação do MedicFlow Go"
    >
      <div className="mx-auto flex max-w-xl items-end px-2">
        {item(home)}
        {item(guides)}
        <div className="flex flex-1 justify-center">
          <Link
            to="/m/capturar"
            className="-mt-6 flex h-16 w-16 flex-col items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg ring-4 ring-background"
            aria-label="Fotografar guia"
          >
            <Camera className="h-6 w-6" aria-hidden />
            <span className="text-[10px] font-semibold">Fotografar</span>
          </Link>
        </div>
        {item(sends)}
        {item(contracts)}
      </div>
    </nav>
  );
}
