import { test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAllActiveRows } from "../../../src/lib/server/tiss-catalog-backend";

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
