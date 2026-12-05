/**
 * Substituto de "sharp" no build do Cloudflare Workers (staging) — ver
 * vite.config.ts. sharp é nativo e não carrega no Workers; com este stub o
 * servidor sobe e o recorte do fallback semântico falha por campo (o campo
 * mantém a leitura original do OCR). Na Vercel o sharp real é usado.
 */
function sharpUnavailable(): never {
  throw new Error("Recorte de imagem indisponível neste servidor (sharp).");
}

export default sharpUnavailable;
