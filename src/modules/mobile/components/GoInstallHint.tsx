/**
 * Convite para instalar o MedicFlow Go na tela inicial.
 * - Android/Chrome/Edge: botão que dispara o prompt nativo (beforeinstallprompt).
 * - iPhone/iPad (Safari): instrução "Compartilhar → Adicionar à Tela de Início",
 *   pois o iOS não oferece prompt programático.
 * Some quando o app já está instalado ou a pessoa dispensa.
 */
import { useEffect, useState } from "react";
import { Download, Share, X } from "lucide-react";

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

const DISMISS_KEY = "medicflow:go-install-dismissed";

function isStandalone(): boolean {
  return (
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function isIos(): boolean {
  const ua = window.navigator.userAgent;
  return /iPad|iPhone|iPod/.test(ua) || (ua.includes("Macintosh") && "ontouchend" in document);
}

export function GoInstallHint() {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [showIos, setShowIos] = useState(false);
  const [hidden, setHidden] = useState(true);

  useEffect(() => {
    if (isStandalone()) return;
    try {
      if (window.localStorage.getItem(DISMISS_KEY) === "1") return;
    } catch {
      /* segue */
    }
    setHidden(false);
    if (isIos()) setShowIos(true);
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setDeferred(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => setHidden(true);
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (hidden || (!deferred && !showIos)) return null;

  const dismiss = () => {
    setHidden(true);
    try {
      window.localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      /* segue */
    }
  };

  return (
    <div className="mb-4 flex items-start gap-3 rounded-xl border border-primary/30 bg-primary/5 p-3 text-sm">
      <div className="min-w-0 flex-1">
        <p className="font-semibold">Instale o MedicFlow Go</p>
        {deferred ? (
          <p className="mt-0.5 text-xs text-muted-foreground">
            Abre direto na câmera de guias, em tela cheia, como um aplicativo.
          </p>
        ) : (
          <p className="mt-0.5 text-xs text-muted-foreground">
            No Safari, toque em{" "}
            <Share className="inline h-3.5 w-3.5 align-text-bottom" aria-label="Compartilhar" />{" "}
            <strong>Compartilhar</strong> e depois em <strong>Adicionar à Tela de Início</strong>.
          </p>
        )}
        {deferred ? (
          <button
            type="button"
            className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground"
            onClick={async () => {
              await deferred.prompt();
              const choice = await deferred.userChoice;
              setDeferred(null);
              if (choice.outcome === "accepted") setHidden(true);
            }}
          >
            <Download className="h-4 w-4" aria-hidden />
            Instalar app
          </button>
        ) : null}
      </div>
      <button
        type="button"
        onClick={dismiss}
        className="rounded-md p-1 text-muted-foreground hover:bg-accent"
        aria-label="Dispensar"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
