/**
 * MedicFlow Go — acesso independente do painel: quem abre /m sem sessão entra
 * pelo login do próprio app (/m/entrar, dentro do escopo do PWA) e volta para
 * onde estava; o painel continua usando /login.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  GO_FORGOT_PASSWORD_PATH,
  GO_LOGIN_PATH,
  evaluateRouteGuard,
  isPublicPath,
  safeGoNext,
} from "../../../src/lib/auth/route-guard.ts";
import type { AuthContext } from "../../../src/lib/auth/types.ts";

const anonymous: AuthContext = { session: null, user: null, profile: null, tenantId: null };
const loggedIn = {
  session: {},
  user: { id: "u1" },
  profile: { id: "u1", role: "financial" },
  tenantId: "t1",
} as unknown as AuthContext;
const noProfile = { ...loggedIn, profile: null } as AuthContext;

describe("MedicFlow Go — acesso sem passar pelo painel", () => {
  it("/m sem sessão vai para o login do Go, não para /login", () => {
    assert.deepEqual(evaluateRouteGuard("/m", anonymous), {
      allowed: false,
      redirectTo: GO_LOGIN_PATH,
    });
  });

  it("subrota do Go guarda o destino para voltar depois do login", () => {
    assert.deepEqual(evaluateRouteGuard("/m/capturar", anonymous), {
      allowed: false,
      redirectTo: GO_LOGIN_PATH,
      search: { next: "/m/capturar" },
    });
    assert.deepEqual(evaluateRouteGuard("/m/guias", noProfile), {
      allowed: false,
      redirectTo: GO_LOGIN_PATH,
      search: { next: "/m/guias" },
    });
  });

  it("o login do Go é público e, já logado, leva ao app", () => {
    assert.equal(isPublicPath(GO_LOGIN_PATH), true);
    assert.deepEqual(evaluateRouteGuard(GO_LOGIN_PATH, anonymous), { allowed: true });
    assert.deepEqual(evaluateRouteGuard(GO_LOGIN_PATH, loggedIn), {
      allowed: false,
      redirectTo: "/m",
    });
  });

  it("'Esqueci minha senha' do Go é público e fica no escopo /m", () => {
    assert.equal(GO_FORGOT_PASSWORD_PATH.startsWith("/m/"), true);
    assert.equal(isPublicPath(GO_FORGOT_PASSWORD_PATH), true);
    assert.deepEqual(evaluateRouteGuard(GO_FORGOT_PASSWORD_PATH, anonymous), { allowed: true });
    assert.deepEqual(evaluateRouteGuard(GO_FORGOT_PASSWORD_PATH, loggedIn), {
      allowed: false,
      redirectTo: "/m",
    });
    assert.equal(safeGoNext(GO_FORGOT_PASSWORD_PATH), "/m");
  });

  it("logado, /m abre direto", () => {
    assert.deepEqual(evaluateRouteGuard("/m", loggedIn), { allowed: true });
  });

  it("painel continua usando /login", () => {
    assert.deepEqual(evaluateRouteGuard("/central", anonymous), {
      allowed: false,
      redirectTo: "/login",
    });
    assert.deepEqual(evaluateRouteGuard("/login", loggedIn), { allowed: false, redirectTo: "/" });
  });

  it("'/mais' não é rota do Go", () => {
    assert.deepEqual(evaluateRouteGuard("/mais", anonymous), {
      allowed: false,
      redirectTo: "/login",
    });
  });
});

describe("MedicFlow Go — destino seguro após o login", () => {
  it("aceita só caminhos internos do Go", () => {
    assert.equal(safeGoNext("/m/guia/abc"), "/m/guia/abc");
    assert.equal(safeGoNext("/m"), "/m");
    assert.equal(safeGoNext("/central"), "/m");
    assert.equal(safeGoNext("https://evil.example/m"), "/m");
    assert.equal(safeGoNext("//evil.example/m"), "/m");
    assert.equal(safeGoNext("/m\\..\\x"), "/m");
    assert.equal(safeGoNext(undefined), "/m");
    assert.equal(safeGoNext(42), "/m");
  });

  it("não volta para a própria tela de login", () => {
    assert.equal(safeGoNext(GO_LOGIN_PATH), "/m");
    assert.equal(safeGoNext(`${GO_LOGIN_PATH}?next=/m/guias`), "/m");
  });
});
