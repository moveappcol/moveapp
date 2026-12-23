"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

declare global {
  interface Window {
    __uniqueInstallPrompt?: BeforeInstallPromptEvent;
  }
}

/** La app nativa ya está en las dos tiendas: en iPhone este botón manda
 * derecho al App Store (ascAppId 6809840851) y en Android a Google Play
 * (com.uniqueappcol.app), en vez de pasar por el flujo de instalar como PWA.
 * En computador se deja el flujo de PWA como estaba. */
const APP_STORE_URL = "https://apps.apple.com/app/id6809840851";
const PLAY_STORE_URL = "https://play.google.com/store/apps/details?id=com.uniqueappcol.app";

/** En Android/Chrome, este evento nos da el diálogo nativo de instalación
 * -- un solo clic en "Instalar" y listo. En iPhone, Apple no expone ninguna
 * API para disparar "Agregar a pantalla de inicio" desde código: ahí no
 * queda otra que mandar a la guía de pasos manuales. */
/** sobreVerde: el hero de Black Friday tiene fondo verde, donde el botón
 * verde de siempre desaparece — ahí va en coral. */
export default function InstallAppButton({ label, sobreVerde = false }: { label: string; sobreVerde?: boolean }) {
  const router = useRouter();
  // El servidor no tiene matchMedia — ahí simplemente asumimos "no
  // instalado" (el botón se muestra) y, si el cliente ya lo tenía
  // instalado como PWA, se oculta apenas hidrata.
  const [installed, setInstalled] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(display-mode: standalone)").matches
  );
  // beforeinstallprompt dispara una sola vez por carga de página, y a veces
  // llega antes de que React termine de hidratar -- si solo lo
  // escucháramos con addEventListener en un efecto, ya lo habríamos
  // perdido para siempre. El script inline en layout.tsx
  // (strategy="beforeInteractive") lo agarra apenas carga el HTML, mucho
  // antes que este componente, y lo deja guardado en
  // window.__uniqueInstallPrompt -- lo leemos acá, en el primer render.
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(() => {
    if (typeof window === "undefined") return null;
    if (/SamsungBrowser/i.test(navigator.userAgent)) return null;
    return window.__uniqueInstallPrompt ?? null;
  });
  const [isIOS] = useState(
    () => typeof window !== "undefined" && /iPhone|iPad|iPod/i.test(navigator.userAgent)
  );
  const [isAndroid] = useState(
    () => typeof window !== "undefined" && /Android/i.test(navigator.userAgent)
  );

  useEffect(() => {
    const isSamsungInternet = /SamsungBrowser/i.test(navigator.userAgent);

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      window.__uniqueInstallPrompt = e as BeforeInstallPromptEvent;
      // Samsung Internet (y otros navegadores de fábrica en Android) generan
      // su propio instalador con metadatos de una versión vieja de Android,
      // y Play Protect lo bloquea como "app no segura" -- el de Chrome no
      // tiene ese problema. Por eso acá no lo guardamos: dejamos que
      // handleClick mande a esos navegadores directo a Chrome en vez de
      // intentar el instalador roto.
      if (isSamsungInternet) return;
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => setInstalled(true);

    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (installed) return null;

  const handleClick = async () => {
    if (isIOS) {
      // Directo al App Store. Antes se probaba primero el scheme de la app
      // (por si ya estaba instalada), pero cuando no lo está Safari no lo
      // ignora: muestra una alerta de "dirección no válida" antes de que
      // llegara el respaldo al App Store. Si ya la tiene instalada, el App
      // Store le muestra "Abrir" igual.
      window.location.href = APP_STORE_URL;
      return;
    }
    if (isAndroid) {
      // Directo a Google Play — en Android el enlace https abre la app de
      // Play Store (también desde Samsung Internet), así que ya no hace
      // falta el instalador de PWA ni el desvío a Chrome.
      window.location.href = PLAY_STORE_URL;
      return;
    }
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === "accepted") setInstalled(true);
      setDeferredPrompt(null);
      delete window.__uniqueInstallPrompt;
      return;
    }
    if (/SamsungBrowser/i.test(navigator.userAgent)) {
      const url = `${window.location.origin}/instalar`;
      window.location.href = `intent://${url.replace(/^https?:\/\//, "")}#Intent;scheme=https;package=com.android.chrome;end;`;
      return;
    }
    router.push("/instalar");
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      className={`inline-flex items-center gap-2 rounded-full px-6 py-3 font-heading text-sm font-semibold text-white transition-opacity hover:opacity-90 ${
        sobreVerde ? "bg-move-coral" : "bg-move-green"
      }`}
    >
      <svg viewBox="0 0 24 24" className="h-4 w-4 fill-none stroke-white stroke-[2.2]">
        <path d="M12 3v13" strokeLinecap="round" />
        <path d="M7 11l5 5 5-5" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M5 20h14" strokeLinecap="round" />
      </svg>
      {label}
    </button>
  );
}
