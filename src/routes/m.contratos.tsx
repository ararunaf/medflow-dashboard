import { createFileRoute } from "@tanstack/react-router";
import { GO_BRANDING } from "@/lib/assets";
import { GoContractsPage } from "@/modules/mobile/pages/GoContractsPage";

export const Route = createFileRoute("/m/contratos")({
  head: () => ({ meta: [{ title: `Contratos — ${GO_BRANDING.name}` }] }),
  component: GoContractsPage,
});
