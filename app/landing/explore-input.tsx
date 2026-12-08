"use client";

import { useEffect, useRef, useState, type FocusEvent, type FormEvent, type KeyboardEvent } from "react";
import { useTranslations } from "next-intl";
import { ArrowRight, ArrowUp, Globe, Loader2 } from "lucide-react";
import { Link, useRouter } from "@/i18n/navigation";
import dynamic from "next/dynamic";
import type { ExploreInput as ExploreInputValue } from "@/lib/explore/types";
import { ServicesDialog } from "./services-dialog";
import { useRichMotion } from "./use-rich-motion";

// WebGL solo en escritorio con mouse (useRichMotion): en mobile/reduce el chunk ni se descarga.
const WebThreads = dynamic(() => import("./web-threads"), { ssr: false });

const TEXT_MAX = 1000;
/** Energía que suma cada tecla: ~6 teclas llevan los hilos al máximo. */
const ENERGY_STEP = 0.18;
const URL_MAX = 300;
const TEXT_MAX_HEIGHT = 112; // ~4 líneas
const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;

/** "https://www.Loruppa.com/x" → "loruppa.com"; "" si no parece un dominio. */
function toDomain(value: string) {
  const host = value.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split(/[/?#:]/)[0] ?? "";
  return host.length <= 253 && DOMAIN_RE.test(host) ? host : "";
}

type ErrorKind = "" | "quota" | "account" | "limit" | "failed";

/**
 * Favicon del dominio; globo neutro hasta que carga (montar con key={domain} para no mostrar el de otro dominio).
 * Carrera: /api/favicon (gstatic, 404 real si Google no lo tiene) contra /favicon.ico del propio sitio; gana el primero que carga.
 */
function DomainIcon({ domain }: { domain: string }) {
  const [winner, setWinner] = useState(-1);
  const sources = [
    `/api/favicon?domain=${encodeURIComponent(domain)}&v=2`,
    `https://${domain}/favicon.ico`,
  ];
  return (
    <span className="relative grid size-5 flex-none place-items-center">
      {winner < 0 && <Globe size={16} className="text-(color:--ash-500)" aria-hidden="true" />}
      {sources.map((src, index) => (
        // eslint-disable-next-line @next/next/no-img-element -- favicon externo de 32px
        <img
          key={src}
          src={src}
          alt=""
          width={20}
          height={20}
          referrerPolicy="no-referrer"
          onLoad={(event) => { if (event.currentTarget.naturalWidth > 1) setWinner((current) => (current < 0 ? index : current)); }}
          className={`absolute inset-0 size-5 rounded ${winner === index ? "" : "invisible"}`}
        />
      ))}
    </span>
  );
}

/**
 * Caja que arranca el flujo /explorar (texto, web o servicios). Hero de la landing, o `inline` dentro de la app
 * (sin fondo animado): con sesión la corrida queda ligada a la cuenta.
 */
export function ExploreInput({ inline = false }: { inline?: boolean }) {
  const t = useTranslations("Landing.hero.explore");
  const router = useRouter();
  const [mode, setMode] = useState<"text" | "web">("web");
  const [text, setText] = useState("");
  const [url, setUrl] = useState("");
  const [focused, setFocused] = useState(false);
  // Fondo: cada tecla con el recuadro enfocado suma energía a los hilos (más rápidos, intensos y numerosos); al desenfocar vuelven solos.
  const [energy, setEnergy] = useState(0);
  const charge = () => setEnergy((value) => Math.min(1, value + ENERGY_STEP));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrorKind>("");
  const [servicesOpen, setServicesOpen] = useState(false);
  const urlRef = useRef<HTMLInputElement>(null);
  const richMotion = useRichMotion();

  // SSR deja el input editable antes de hidratar: lo escrito o pegado en ese lapso queda en el DOM pero no en el estado
  // (botón deshabilitado hasta otra tecla). Al montar se copia el valor del DOM al estado.
  useEffect(() => {
    const typed = urlRef.current?.value;
    if (typed) setUrl(typed);
  }, []);

  // Al volver atrás tras router.push("/explorar") la página se restaura con su estado (cacheComponents/Activity o bfcache):
  // busy quedaba en true y el modal no se podía cerrar. Se resetea al ocultarse y al restaurarse desde bfcache.
  useEffect(() => {
    const restore = (event: PageTransitionEvent) => { if (event.persisted) { setBusy(false); setServicesOpen(false); } };
    window.addEventListener("pageshow", restore);
    return () => {
      window.removeEventListener("pageshow", restore);
      setBusy(false);
      setServicesOpen(false);
    };
  }, []);

  const domain = mode === "web" ? toDomain(url) : "";
  const valid = mode === "text" ? text.trim().length >= 3 : Boolean(domain);
  const active = valid && focused;
  const hint = valid || busy || error ? "" : mode === "text" ? t("hintText") : t("hintWeb");

  async function start(input: ExploreInputValue) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/explore/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input }),
      });
      if (response.ok) {
        router.push("/explorar");
        return;
      }
      const code = response.status === 429 || response.status === 403 ? String(((await response.json().catch(() => null)) as { error?: unknown } | null)?.error ?? "") : "";
      setError(code === "business_limit" ? "limit" : code === "account_quota" ? "account" : response.status === 429 ? "quota" : "failed");
    } catch {
      setError("failed");
    }
    setBusy(false);
  }

  function submit(event?: FormEvent) {
    event?.preventDefault();
    if (!valid) return;
    void start(mode === "text" ? { mode: "text", description: text.trim() } : { mode: "web", url: url.trim() });
  }

  function onTextKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  }

  function fitText(el: HTMLTextAreaElement | null) {
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, TEXT_MAX_HEIGHT)}px`;
  }

  function onBlur(event: FocusEvent<HTMLFormElement>) {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setFocused(false);
      setEnergy(0);
    }
  }

  const errorNode = error === "quota"
    ? t.rich("quota", { link: (chunks) => <Link href="/register" className="font-semibold text-(color:--ink) underline decoration-(--lime-dark) decoration-2 underline-offset-2">{chunks}</Link> })
    : error === "account" ? t("accountQuota")
    : error === "limit" ? t("businessLimit")
    : error === "failed" ? t("failed") : null;

  const toggleClass = (on: boolean) =>
    `relative min-h-7 rounded-[7px] px-2.5 text-[13px] pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-1.5 pointer-coarse:after:content-[''] font-semibold transition-colors outline-none focus-visible:shadow-[0_0_0_3px_color-mix(in_srgb,var(--lime)_55%,transparent)] ${on ? "bg-(--paper) text-(color:--ink) shadow-[0_1px_2px_color-mix(in_srgb,var(--ash-950)_14%,transparent)]" : "text-(color:--muted) hover:text-(color:--ink)"}`;

  return (
    <div className={`mx-auto grid w-full max-w-[560px] justify-items-center gap-3 ${inline ? "" : "mt-12"}`}>
      <form
        className="relative isolate w-full"
        onSubmit={submit}
        onFocus={() => setFocused(true)}
        onBlur={onBlur}
        aria-busy={busy || undefined}
      >
        <div
          className={`flex w-full flex-col gap-1.5 rounded-[18px] border bg-(--paper) p-2 text-left transition-[border-color,box-shadow] ${active ? "border-(--ink) shadow-[0_0_0_1px_var(--ink),0_0_32px_-2px_color-mix(in_srgb,var(--lime)_75%,transparent)]" : "border-(--lime-dark) shadow-[0_0_0_1px_color-mix(in_srgb,var(--lime)_60%,transparent),0_0_28px_-4px_color-mix(in_srgb,var(--lime)_70%,transparent)]"}`}
        >
          <div role="group" aria-label={t("modeLabel")} className="inline-flex w-fit gap-0.5 rounded-[9px] bg-(--ash-100) p-0.5">
            <button type="button" className={toggleClass(mode === "text")} aria-pressed={mode === "text"} onClick={() => { setMode("text"); setError(""); }}>{t("modeText")}</button>
            <button type="button" className={toggleClass(mode === "web")} aria-pressed={mode === "web"} onClick={() => { setMode("web"); setError(""); }}>{t("modeWeb")}</button>
          </div>
          <div className="flex items-end gap-2">
            {mode === "text" ? (
              <textarea
                ref={fitText}
                rows={1}
                value={text}
                maxLength={TEXT_MAX}
                disabled={busy}
                onChange={(event) => { setText(event.target.value); fitText(event.target); charge(); }}
                onKeyDown={onTextKeyDown}
                placeholder={t("textPlaceholder")}
                aria-label={t("textLabel")}
                className="min-h-10 flex-1 resize-none border-0 bg-transparent px-2 py-2 text-[16px] leading-6 text-(color:--ink) outline-none! placeholder:text-(color:--ash-500) disabled:opacity-60"
                style={{ maxHeight: TEXT_MAX_HEIGHT }}
              />
            ) : (
              <input
                type="text"
                inputMode="url"
                autoComplete="url"
                autoCapitalize="off"
                spellCheck={false}
                ref={urlRef}
                value={url}
                maxLength={URL_MAX}
                disabled={busy}
                onChange={(event) => { setUrl(event.target.value); charge(); }}
                placeholder={t("webPlaceholder")}
                aria-label={t("webLabel")}
                className="min-h-10 flex-1 border-0 bg-transparent px-2 text-[16px] text-(color:--ink) outline-none! placeholder:text-(color:--ash-500) disabled:opacity-60"
              />
            )}
            <button
              type="submit"
              disabled={!valid || busy}
              aria-label={t("submit")}
              aria-describedby={hint ? "explore-hint" : undefined}
              title={hint || undefined}
              className={`grid size-10 flex-none place-items-center rounded-[10px] transition-colors outline-none focus-visible:shadow-[0_0_0_3px_color-mix(in_srgb,var(--lime)_55%,transparent)] disabled:cursor-not-allowed ${valid || busy ? "bg-(--lime) text-(color:--ash-950) hover:bg-(--lime-dark)" : "border border-dashed border-(--ash-300) bg-(--ash-100) text-(color:--ash-500)"}`}
            >
              {busy ? <Loader2 className="animate-spin motion-reduce:animate-none" size={18} aria-hidden="true" /> : <ArrowUp size={18} aria-hidden="true" />}
            </button>
          </div>
        </div>
        {/* Fondo: el pinch (cruce) queda en el centro del recuadro. Lienzo alto (760px) con spread reducido en proporción
            (mismo dibujo que con 440px y 0.23) para que los hilos excitados no toquen el borde; la máscara funde arriba y abajo. */}
        {inline ? null : <div aria-hidden="true" className="pointer-events-none absolute top-1/2 left-1/2 -z-10 h-[760px] w-screen -translate-x-1/2 -translate-y-1/2 [mask-image:linear-gradient(to_bottom,transparent,black_22%,black_78%,transparent)]">
          {/* Mobile, táctil o reduced motion: frame fijo del mismo fondo (imagen, sin WebGL). */}
          <div data-threads-static className="absolute inset-0 bg-size-[100%_100%] bg-no-repeat max-md:bg-[url(/landing/threads-hero.webp)] pointer-coarse:bg-[url(/landing/threads-hero.webp)] motion-reduce:bg-[url(/landing/threads-hero.webp)]" />
          {richMotion ? <WebThreads colors={["#1b6b00", "#2eff00"]} thickness={1.6} brightness={2.4} spread={0.133} pulses={0.3} falloff={0.5} pinch={0.5} position={0.5} lightMode excite={focused ? energy : 0} /> : null}
        </div>}
        {domain && focused && !busy && (
          <button
            type="button"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => submit()}
            className="absolute inset-x-0 top-[calc(100%+6px)] z-10 flex min-h-12 items-center gap-3 rounded-[14px] border border-(--line) bg-(--paper) px-3 text-left shadow-[0_18px_36px_-20px_color-mix(in_srgb,var(--ash-950)_40%,transparent)] outline-none hover:bg-(--ash-50) focus-visible:border-(--ink)"
          >
            <DomainIcon key={domain} domain={domain} />
            <span className="min-w-0 flex-1 truncate text-[14px]">
              <strong className="font-semibold text-(color:--ink)">{domain}</strong>
              <span className="ml-2 text-(color:--muted)">{t("research")}</span>
            </span>
            <ArrowRight size={16} className="flex-none text-(color:--ink)" aria-hidden="true" />
          </button>
        )}
      </form>
      {hint ? <p id="explore-hint" className="m-0 text-center text-[13px] leading-normal text-(color:--muted)">{hint}</p> : null}
      {errorNode && !servicesOpen ? <p className="m-0 text-center text-[13px] leading-normal text-(color:--ash-800)" role="alert">{errorNode}</p> : null}
      <button
        type="button"
        onClick={() => { setError(""); setServicesOpen(true); }}
        aria-haspopup="dialog"
        className="inline-flex min-h-10 items-center rounded-md px-1 text-[13px] font-medium text-(color:--muted) underline decoration-(--ash-300) underline-offset-4 transition-colors outline-none hover:text-(color:--ink) focus-visible:shadow-[0_0_0_3px_color-mix(in_srgb,var(--lime)_55%,transparent)]"
      >
        {t("services")}
      </button>
      <ServicesDialog
        open={servicesOpen}
        onClose={() => { if (!busy) { setServicesOpen(false); setError(""); } }}
        onSubmit={(input) => void start(input)}
        busy={busy}
        error={errorNode}
      />
    </div>
  );
}
