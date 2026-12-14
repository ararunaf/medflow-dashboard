import type { AuthContext } from "./types";

/** Login do MedicFlow Go: fica DENTRO do escopo /m do app instalado (PWA). */
export const GO_LOGIN_PATH = "/m/entrar";
/** "Esqueci minha senha" do MedicFlow Go (também dentro do escopo /m). */
export const GO_FORGOT_PASSWORD_PATH = "/m/esqueci-senha";

const GO_PUBLIC_PATHS = [GO_LOGIN_PATH, GO_FORGOT_PASSWORD_PATH];

function isGoPublicPath(pathname: string): boolean {
  return GO_PUBLIC_PATHS.some((p) => pathname === p || pathname === `${p}/`);
}

export type RouteGuardRedirect = "/login" | "/" | typeof GO_LOGIN_PATH | "/m";

export type RouteGuardResult =
  | { allowed: true }
  | {
      allowed: false;
      redirectTo: RouteGuardRedirect;
      /** Para onde voltar depois do login (só rotas /m). */
      search?: { next: string };
    };

export function isGoPath(pathname: string): boolean {
  return pathname === "/m" || pathname.startsWith("/m/");
}

export function isPublicPath(pathname: string): boolean {
  return (
    pathname === "/login" ||
    pathname.startsWith("/login/") ||
    isGoPublicPath(pathname) ||
    pathname === "/site" ||
    pathname.startsWith("/site/")
  );
}

/**
 * Destino seguro do MedicFlow Go após o login: só caminhos internos do app
 * mobile (evita open redirect e evita voltar para a própria tela de login).
 */
export function safeGoNext(next: unknown): string {
  if (typeof next !== "string") return "/m";
  const path = next.trim();
  if (!isGoPath(path.split(/[?#]/)[0]!)) return "/m";
  if (path.startsWith("//") || path.includes("\\")) return "/m";
  const bare = path.split(/[?#]/)[0]!;
  if (isGoPublicPath(bare)) return "/m";
  return path;
}

function loginRedirect(pathname: string): RouteGuardResult {
  // Quem abriu o app mobile entra pelo login do próprio app (escopo /m): no
  // app instalado, ir para /login saía do escopo e abria em modo navegador,
  // e depois do login a pessoa caía no painel completo.
  if (isGoPath(pathname)) {
    const next = safeGoNext(pathname);
    return {
      allowed: false,
      redirectTo: GO_LOGIN_PATH,
      ...(next !== "/m" ? { search: { next } } : {}),
    };
  }
  return { allowed: false, redirectTo: "/login" };
}

/** Espelha as regras de `__root.tsx` beforeLoad — testável sem router. */
export function evaluateRouteGuard(pathname: string, auth: AuthContext): RouteGuardResult {
  const isPublic = isPublicPath(pathname);

  if (!auth.user && !isPublic) {
    return loginRedirect(pathname);
  }
  if (auth.user && !auth.profile && !isPublic) {
    return loginRedirect(pathname);
  }
  if (auth.user && auth.profile && (pathname === "/login" || pathname === "/login/esqueci-senha")) {
    return { allowed: false, redirectTo: "/" };
  }
  if (auth.user && auth.profile && isGoPublicPath(pathname)) {
    return { allowed: false, redirectTo: "/m" };
  }

  return { allowed: true };
}
