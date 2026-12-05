/*
 * MedicFlow Go — service worker mínimo (escopo /m).
 *
 * De propósito NÃO guarda nada em cache: as telas mostram dados de pacientes
 * e valores (LGPD), e um celular perdido não pode levar guias junto. O worker
 * só existe para o app ser instalável e para mostrar um aviso claro quando a
 * navegação falha por falta de rede, em vez da página de erro do navegador.
 */
const OFFLINE_HTML = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>MedicFlow Go — sem conexão</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;
background:#0f172a;color:#e2e8f0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:24px}
main{max-width:360px;text-align:center}h1{font-size:20px;margin:0 0 8px}p{font-size:15px;line-height:1.5;color:#94a3b8}
button{margin-top:16px;border:0;border-radius:12px;padding:14px 20px;font-size:16px;font-weight:600;background:#38bdf8;color:#0f172a;width:100%}</style>
</head><body><main><h1>Sem conexão com a internet</h1>
<p>O MedicFlow Go precisa de internet para ler a guia, auditar e consultar valores. Nenhum dado fica salvo no aparelho.</p>
<button onclick="location.reload()">Tentar de novo</button></main></body></html>`;

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.mode !== "navigate") return; // dados, imagens e API: rede direta, sem interceptar
  event.respondWith(
    fetch(request).catch(
      () =>
        new Response(OFFLINE_HTML, {
          status: 503,
          headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
        }),
    ),
  );
});
