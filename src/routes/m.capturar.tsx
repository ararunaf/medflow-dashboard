import { createFileRoute } from "@tanstack/react-router";
import { GO_BRANDING } from "@/lib/assets";
import { GoCapturePage } from "@/modules/mobile/pages/GoCapturePage";

export const Route = createFileRoute("/m/capturar")({
  head: () => ({ meta: [{ title: `Fotografar guia — ${GO_BRANDING.name}` }] }),
  component: GoCapturePage,
});
