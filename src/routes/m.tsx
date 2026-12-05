import { Outlet, createFileRoute } from "@tanstack/react-router";
import { GO_BRANDING } from "@/lib/assets";
import { GoShell } from "@/modules/mobile/components/GoShell";

/**
 * MedicFlow Go — app mobile instalável (PWA) sobre o mesmo backend do MedicFlow.
 * Autenticação, tenant e permissões vêm do beforeLoad raiz (mesmas regras do painel).
 */
export const Route = createFileRoute("/m")({
  head: () => ({
    meta: [
      { title: GO_BRANDING.manifestName },
      {
        name: "description",
        content:
          "Fotografe a guia TISS, confira os campos lidos, veja o que pode gerar glosa e acompanhe valores, lotes e retornos.",
      },
    ],
  }),
  component: GoLayout,
});

function GoLayout() {
  return (
    <GoShell>
      <Outlet />
    </GoShell>
  );
}
