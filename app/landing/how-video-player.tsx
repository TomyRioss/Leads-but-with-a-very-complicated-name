"use client";

import { useEffect, useRef, useState } from "react";

/** Reel vertical (9:16). Se reproduce solo mientras está a la vista; con prefers-reduced-motion no se anima y muestra controles. */
export function HowVideoPlayer({ label }: { label: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(query.matches);
    if (query.matches) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) video.play().catch(() => {});
      else video.pause();
    }, { threshold: 0.4 });
    observer.observe(video);
    return () => observer.disconnect();
  }, []);

  return (
    <video
      ref={ref}
      className="mt-8 lg:mt-16 block aspect-[9/16] w-full max-w-[min(100%,420px)] bg-(--ash-100) object-cover lg:max-w-[480px] lg:justify-self-start"
      src="/landing/leadta-reel-app.mp4"
      poster="/landing/leadta-reel-app-poster.webp"
      aria-label={label}
      width={720}
      height={1280}
      muted
      loop
      playsInline
      preload="metadata"
      controls={reduced}
    />
  );
}
