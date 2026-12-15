import { test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  createCatalogRefresher,
  fetchAllActiveRows,
} from "../../../src/lib/server/tiss-catalog-backend";

/** Cliente falso que, como o PostgREST, nunca devolve mais que `maxRows` linhas. */
function fakeClient(total: number, maxRows = 1000) {
  const rows = Array.from({ length: total }, (_, i) => ({
    code: `C${String(i).padStart(5, "0")}`,
  }));
  const calls: Array<[number, number]> = [];
  const client = {
    from: () => {
      let range: [number, number] = [0, Number.MAX_SAFE_INTEGER];
      const q = {
        select: () => q,
        eq: () => q,
        order: () => q,
        range: (a: number, b: number) => {
          range = [a, b];
          calls.push(range);
          return q;
        },
        then: (resolve: (v: unknown) => void) => {
          const [a, b] = range;
          const n = Math.min(b - a + 1, maxRows);
          resolve({ data: rows.slice(a, a + n), error: null });
        },
      };
      return q;
    },
  } as unknown as SupabaseClient;
  return { client, calls };
}

test("catálogo TISS: lê todas as páginas além do limite de 1000 linhas", async () => {
  const { client, calls } = fakeClient(14_235);
  const rows = await fetchAllActiveRows<{ code: string }>(
    client,
    "tiss_cid10_codes",
    "code",
    "code",
  );
  assert.equal(rows.length, 14_235);
  assert.equal(rows.at(-1)!.code, "C14234");
  assert.equal(calls.length, 15);
});

test("catálogo TISS: total múltiplo exato da página termina com página vazia", async () => {
  const { client, calls } = fakeClient(2000);
  const rows = await fetchAllActiveRows<{ code: string }>(client, "t", "code", "code");
  assert.equal(rows.length, 2000);
  assert.equal(calls.length, 3);
});

test("catálogo TISS: erro de leitura é propagado com o nome da tabela", async () => {
  const client = {
    from: () => {
      const q = {
        select: () => q,
        eq: () => q,
        order: () => q,
        range: () => q,
        then: (r: (v: unknown) => void) => r({ data: null, error: { message: "boom" } }),
      };
      return q;
    },
  } as unknown as SupabaseClient;
  await assert.rejects(
    fetchAllActiveRows(client, "tiss_tuss_procedures", "c", "c"),
    /tiss_tuss_procedures \(boom\)/,
  );
});

// ---------------------------------------------------------------- recarga automática

function harness(results: Array<number | Error>) {
  let t = 0;
  let calls = 0;
  const errors: unknown[] = [];
  const refresher = createCatalogRefresher({
    ttlMs: 600_000,
    retryAfterMs: 60_000,
    now: () => t,
    onRefreshError: (e) => errors.push(e),
    load: () => {
      const r = results[Math.min(calls, results.length - 1)]!;
      calls++;
      return r instanceof Error
        ? Promise.reject(r)
        : Promise.resolve({ proceduresLoaded: r, cid10CodesLoaded: r });
    },
  });
  return {
    refresher,
    errors,
    advance: (ms: number) => (t += ms),
    calls: () => calls,
    flush: () => new Promise((r) => setImmediate(r)),
  };
}

test("recarga: 1ª chamada espera a carga; chamadas concorrentes não duplicam", async () => {
  const h = harness([10]);
  const [a, b] = await Promise.all([h.refresher(), h.refresher()]);
  assert.equal(a?.cid10CodesLoaded, 10);
  assert.equal(b?.cid10CodesLoaded, 10);
  assert.equal(h.calls(), 1);
});

test("recarga: antes de 10 min não recarrega; depois recarrega em segundo plano", async () => {
  const h = harness([10, 14_233]);
  await h.refresher();
  h.advance(9 * 60_000);
  await h.refresher();
  assert.equal(h.calls(), 1);
  h.advance(60_000);
  const stale = await h.refresher();
  assert.equal(stale?.cid10CodesLoaded, 10, "devolve o atual sem esperar");
  assert.equal(h.calls(), 2);
  await h.refresher(); // recarga em andamento → não dispara outra
  assert.equal(h.calls(), 2);
  await h.flush();
  assert.equal((await h.refresher())?.cid10CodesLoaded, 14_233);
});

test("recarga: falha mantém o catálogo atual e tenta de novo após 1 min", async () => {
  const h = harness([10, new Error("db fora"), 20]);
  await h.refresher();
  h.advance(600_000);
  await h.refresher();
  await h.flush();
  assert.equal(h.errors.length, 1);
  assert.equal((await h.refresher())?.cid10CodesLoaded, 10);
  assert.equal(h.calls(), 2);
  h.advance(60_000);
  await h.refresher();
  await h.flush();
  assert.equal((await h.refresher())?.cid10CodesLoaded, 20);
});

test("recarga: 1ª carga que falha lança e a próxima chamada tenta de novo", async () => {
  const h = harness([new Error("boot"), 10]);
  await assert.rejects(h.refresher(), /boot/);
  assert.equal((await h.refresher())?.cid10CodesLoaded, 10);
});
