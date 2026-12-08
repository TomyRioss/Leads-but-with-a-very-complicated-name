"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useRichMotion } from "./use-rich-motion";

// WebGL solo en escritorio con mouse (useRichMotion): en mobile/reduce el chunk ni se descarga.
const WebThreads = dynamic(() => import("./web-threads"), { ssr: false });

/** Hilos del cierre: WebGL solo en escritorio; en mobile, táctil o reduced motion no se muestran (fondo plano). */
export function ClosingThreads() {
  const richMotion = useRichMotion();
  return richMotion ? <LiveThreads /> : null;
}

/**
 * Hilos verticales que nacen en el borde superior (centro) y se abren hacia abajo.
 * Con angle=90, WebThreads recorre el largo en x = 0.5 ± 0.5/aspect: el borde superior depende de la proporción,
 * así que se mide el contenedor y se ubica ahí el pinch. El spread escala con aspect² para que el abanico llegue a los lados.
 */
function LiveThreads() {
  const ref = useRef<HTMLDivElement>(null);
  const [aspect, setAspect] = useState(0);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0) setAspect(Math.round((width / height) * 100) / 100);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={ref} className="absolute inset-0">
      {aspect ? (
        <WebThreads
          colors={["#1b6b00", "#2eff00"]}
          angle={90}
          pinch={0.5 + 0.5 / aspect}
          position={0.5}
          spread={aspect * aspect * 0.16}
          frequency={4}
          threadCount={12}
          taper={0.5}
          mirror={false}
          glow={0.04}
          thickness={1.6}
          brightness={3.2}
          pulses={0.4}
          falloff={0.5}
          mouseInteraction={false}
          lightMode
        />
      ) : null}
    </div>
  );
}
