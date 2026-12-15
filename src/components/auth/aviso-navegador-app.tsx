"use client";

/** Aviso arriba de crear cuenta / iniciar sesión cuando la persona está en
 * el navegador interno de Instagram (u otra app): ahí Google no deja entrar
 * con Google, así que ese botón se oculta (ver appearanceSinGoogle) y aquí
 * le damos las dos salidas: seguir con su correo o abrir en su navegador. */
export default function AvisoNavegadorApp({
  app,
  plataforma,
  modo,
}: {
  app: string;
  plataforma: "android" | "ios" | null;
  modo: "crear" | "entrar";
}) {
  // La dirección se arma al tocar (con la página actual y su redirect_url):
  // en Android un intent abre Chrome; en iPhone, x-safari-https abre Safari.
  function abrirEnNavegador() {
    const url = window.location.href;
    window.location.href =
      plataforma === "android"
        ? `intent://${url.replace(/^https?:\/\//, "")}#Intent;scheme=https;package=com.android.chrome;end`
        : url.replace(/^https:\/\//, "x-safari-https://");
  }

  return (
    <div className="w-full max-w-sm rounded-2xl border border-move-coral/40 bg-move-coral/5 p-4">
      <p className="font-heading text-sm font-bold text-move-green">Estás en el navegador de {app}</p>
      <p className="mt-1 font-body text-sm text-move-green/80">
        {modo === "crear"
          ? "Aquí Google no deja entrar con tu cuenta de Google. Crea tu cuenta con tu correo abajo, o abre esta página en tu navegador para usar Google."
          : "Aquí Google no deja entrar con tu cuenta de Google. Si te registraste con Google, abre esta página en tu navegador. Si fue con tu correo, entra abajo."}
      </p>
      {plataforma && (
        <button
          type="button"
          onClick={abrirEnNavegador}
          className="mt-3 block w-full rounded-full bg-move-coral px-5 py-2.5 text-center font-heading text-sm font-bold text-white"
        >
          {plataforma === "android" ? "Abrir en Chrome" : "Abrir en Safari"}
        </button>
      )}
      <p className="mt-2 font-body text-xs text-move-green/60">
        Si no se abre: toca los tres puntos (···) arriba a la derecha y elige «Abrir en el navegador».
      </p>
    </div>
  );
}

/** Para <SignIn>/<SignUp> dentro del navegador de una app: sin el botón de
 * Google (no funciona ahí) ni la línea «o» que lo separa del correo. Google
 * es el único botón social, así que se ocultan el bloque y la línea. Van
 * como estilos (no clases) porque los estilos propios de Clerk ganan. */
export const appearanceSinGoogle = {
  elements: {
    socialButtonsRoot: { display: "none" },
    dividerRow: { display: "none" },
  },
};
