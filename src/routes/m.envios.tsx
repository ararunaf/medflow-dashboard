import { createFileRoute } from "@tanstack/react-router";
import { GO_BRANDING } from "@/lib/assets";
import { GoSubmissionsPage } from "@/modules/mobile/pages/GoSubmissionsPage";

export const Route = createFileRoute("/m/envios")({
  head: () => ({ meta: [{ title: `Envios e retornos — ${GO_BRANDING.name}` }] }),
  component: GoSubmissionsPage,
});
