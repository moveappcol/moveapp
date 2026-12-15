/** Aviso arriba de crear cuenta / iniciar sesión cuando la persona está en
 * el navegador interno de Instagram (u otra app): ahí Google no deja entrar
 * con Google, así que ese botón se oculta (ver appearanceSinGoogle) y la
 * persona sigue con su correo. */
export default function AvisoNavegadorApp({ app, modo }: { app: string; modo: "crear" | "entrar" }) {
  return (
    <div className="w-full max-w-sm rounded-2xl border border-move-coral/40 bg-move-coral/5 p-4">
      <p className="font-heading text-sm font-bold text-move-green">Estás en el navegador de {app}</p>
      <p className="mt-1 font-body text-sm text-move-green/80">
        {modo === "crear"
          ? "Aquí Google no deja entrar con tu cuenta de Google. Crea tu cuenta con tu correo abajo."
          : "Aquí Google no deja entrar con tu cuenta de Google. Si te registraste con Google, abre esta página en Safari o Chrome. Si fue con tu correo, entra abajo."}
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
