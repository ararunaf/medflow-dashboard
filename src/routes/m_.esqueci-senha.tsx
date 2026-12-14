import { createFileRoute } from "@tanstack/react-router";
import { ForgotPasswordScreen } from "@/components/auth/forgot-password-screen";
import { GO_BRANDING } from "@/lib/assets";

/** "Esqueci minha senha" do MedicFlow Go — fora do layout /m, dentro do escopo do PWA. */
export const Route = createFileRoute("/m_/esqueci-senha")({
  head: () => ({
    meta: [
      { title: `Recuperar senha — ${GO_BRANDING.name}` },
      { name: "description", content: "Receba por e-mail o link para criar uma nova senha." },
    ],
  }),
  component: GoForgotPasswordPage,
});

function GoForgotPasswordPage() {
  return <ForgotPasswordScreen variant="go" />;
}
