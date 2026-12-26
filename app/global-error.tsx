"use client";

import { useEffect } from "react";

// The last resort: shown when the site's own frame (app/layout.tsx) fails. It replaces the whole document,
// so it carries its own html, body and styles.
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error("Site error", error.digest ?? "", error); }, [error]);
  const button = { padding: "16px 28px", borderRadius: 999, border: 0, background: "#182443", color: "#fff", fontWeight: 700, fontSize: 14, cursor: "pointer" } as const;
  return (
    <html lang="es">
      <body style={{ margin: 0, minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", background: "#fffaf5", color: "#182443", fontFamily: "Arial, Helvetica, sans-serif", textAlign: "center" }}>
        <main role="alert" style={{ padding: 24, maxWidth: 480 }}>
          <h1 style={{ fontSize: 34, margin: 0 }}>Algo no ha ido bien</h1>
          <p style={{ fontSize: 15, lineHeight: 1.7, color: "#68718a", margin: "18px 0 28px" }}>No hemos podido mostrar la tienda. Tu cesta sigue guardada. Vuelve a intentarlo en unos segundos.</p>
          <button type="button" onClick={reset} style={button}>Reintentar</button>
        </main>
      </body>
    </html>
  );
}
