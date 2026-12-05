import { createFileRoute } from "@tanstack/react-router";
import { GO_BRANDING } from "@/lib/assets";
import { GoGuidePage } from "@/modules/mobile/pages/GoGuidePage";

export const Route = createFileRoute("/m/guia/$sessionId")({
  head: () => ({ meta: [{ title: `Guia — ${GO_BRANDING.name}` }] }),
  component: GoGuideRoute,
});

function GoGuideRoute() {
  const { sessionId } = Route.useParams();
  // key: trocar de guia remonta a tela (abas, destaque e workspace zerados).
  return <GoGuidePage key={sessionId} sessionId={sessionId} />;
}
