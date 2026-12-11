"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowLeft, Check, Circle, CircleAlert, Loader2, RotateCcw, Search } from "lucide-react";
import { Link, useRouter } from "@/i18n/navigation";
import { EXPLORE_STEPS, type CompetitorScope, type ExploreCampaign, type ExploreCompetitors, type ExploreProduct, type ExploreProposal, type ExploreRun, type ExploreStep } from "@/lib/explore/types";
import { parsePartialJson } from "@/lib/explore/partial-json";
import { CampaignsStep, CompetitorsStep, Favicon, LeadsStep, ProposalsStep, ResearchStep } from "./explore-steps";
import { SignupDialog } from "./signup-dialog";
import { ProductSummary } from "./product-edit";
import { getSession } from "@/lib/client/session";
import { loadBusinesses, readBusinessCache } from "@/app/active-business";
import { trackMetaCustomOnceForSession } from "@/lib/client/meta-pixel-session";

const FIELD = {
  research: "product",
  competitors: "competitors",
  campaigns: "campaigns",
  leads: "leads",
  proposals: "proposals",
} as const satisfies Record<ExploreStep, keyof ExploreRun>;

// Tiempo que la ficha terminada queda a la vista antes de pasar al paso siguiente (que ya corre de fondo).
const HOLD_MS = 5000;

type LoadState = "loading" | "missing" | "error" | "ready";
type LivePartial = Record<string, unknown> | ExploreProposal[];
type StepStatus = "done" | "running" | "error" | "pending";

function nextStep(run: ExploreRun) {
  return EXPLORE_STEPS.find((step) => run[FIELD[step]] === null) ?? null;
}

const text = (value: unknown) => (typeof value === "string" ? value : "");
const texts = (value: unknown) => (Array.isArray(value) ? value.map(text).filter(Boolean) : []);
const items = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object") : []);

// Fichas a medio escribir: el JSON parcial del modelo, con lo que falta vacío. Devuelven null hasta que haya algo para mostrar.
function liveProduct(raw: Record<string, unknown>, run: ExploreRun): ExploreProduct | null {
  const name = text(raw.name);
  if (!name) return null;
  const domain = run.input.mode === "web" ? run.input.url.replace(/^https?:\/\//, "").replace(/\/.*$/, "") : "";
  return { name, domain, summary: text(raw.summary), location: text(raw.location), country: "" };
}

function liveCompetitors(raw: Record<string, unknown>): ExploreCompetitors | null {
  const headline = text(raw.headline);
  if (!headline) return null;
  return {
    headline,
    valueProps: texts(raw.valueProps),
    buyerSearches: texts(raw.buyerSearches),
    differentiators: texts(raw.differentiators),
    // Dominio a medio escribir ("wix.c"): no se muestra hasta que tenga forma de dominio, así no se piden favicons de más.
    // El modelo a veces manda dominios sueltos ("wix.com") en vez de {name, domain}.
    competitors: (Array.isArray(raw.competitors) ? raw.competitors : []).map((item) => {
      const record = typeof item === "string" ? { domain: item } : item && typeof item === "object" ? item as Record<string, unknown> : {};
      const domain = /\.[a-z]{2,}$/i.test(text(record.domain)) ? text(record.domain) : "";
      const scope: { scope?: CompetitorScope } = record.scope === "local" || record.scope === "international" ? { scope: record.scope } : {};
      return { name: text(record.name) || domain.split(".")[0], domain, ...scope };
    }).filter((item) => item.name),
  };
}

function liveCampaigns(raw: Record<string, unknown>): ExploreCampaign[] | null {
  const list = items(raw.campaigns).filter((item) => text(item.name)).map((item, index): ExploreCampaign => ({
    id: `live-${index}`,
    name: text(item.name),
    icon: (text(item.icon) || "sparkles") as ExploreCampaign["icon"],
    fit: typeof item.fit === "number" ? item.fit : 0,
    pitch: text(item.pitch),
    pain: text(item.pain),
    criteria: texts(item.criteria),
    examples: texts(item.examples),
    keywords: [],
  }));
  return list.length ? list : null;
}

function topCampaign(campaigns: ExploreCampaign[] | null) {
  return campaigns?.reduce<ExploreCampaign | null>((best, item) => (!best || item.fit > best.fit ? item : best), null) ?? null;
}

// manualAdvance (solo ENVIROMENT=dev): desde el paso 2, cada paso espera el botón "Continuar".
export function ExploreShell({ manualAdvance = false }: { manualAdvance?: boolean }) {
  const t = useTranslations("Explore");
  const locale = useLocale();
  const [run, setRun] = useState<ExploreRun | null>(null);
  const [load, setLoad] = useState<LoadState>("loading");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [running, setRunning] = useState<ExploreStep | null>(null);
  const [errors, setErrors] = useState<Partial<Record<ExploreStep, string>>>({});
  const [view, setView] = useState<ExploreStep>("research");
  const [pickedCampaign, setPickedCampaign] = useState("");
  const [signupOpen, setSignupOpen] = useState(false);
  const [signupReason, setSignupReason] = useState<"send" | "unlock">("send");
  const router = useRouter();
  // Reclamo de la corrida (pasa a la cuenta). Devuelve el status HTTP (0 sin red). Sin ediciones se reusa el reclamo en
  // curso o ya hecho; con ediciones se encadena otro después (las aplica aunque la corrida ya esté en la cuenta).
  const claimRef = useRef<Promise<number> | null>(null);
  const claim = useCallback((edits: Record<string, string> = {}) => {
    const hasEdits = Object.keys(edits).length > 0;
    if (claimRef.current && !hasEdits) return claimRef.current;
    const request = (claimRef.current ?? Promise.resolve(0)).then(() => fetch("/api/explore/claim", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ edits }),
    }).then((response) => response.status, () => 0)).then(async (status) => {
      // El claim deja el negocio nuevo activo en el servidor: refrescar la caché del selector antes de seguir (sidebar y vistas lo leen de ahí).
      if (status === 200) {
        const loaded = await loadBusinesses();
        // Meta Pixel CreateBusiness: only when this claim left the account with its first business (the count is the natural "first time" signal).
        if (loaded && readBusinessCache()?.businesses.length === 1) void trackMetaCustomOnceForSession("CreateBusiness");
      }
      return status;
    });
    const tracked: Promise<number> = request.then((status) => {
      if (status !== 200 && claimRef.current === tracked) claimRef.current = null;
      return status;
    });
    claimRef.current = tracked;
    return tracked;
  }, []);
  // Paso 4: espera que el usuario confirme la campaña (antes arrancaba solo con la de mayor afinidad).
  const [campaignConfirmed, setCampaignConfirmed] = useState(false);
  // Paso 5: textos editados (id de lead → cuerpo) y estado del botón "Enviar".
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  // Sesión del visitante para el paso 5: null mientras carga (sin banner de prueba hasta saber que no hay sesión).
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    getSession().then((result) => { if (alive) setSignedIn(Boolean(result.user)); }, () => { if (alive) setSignedIn(false); });
    return () => { alive = false; };
  }, []);
  const [sendError, setSendError] = useState("");
  // Visitante sin sesión: el servidor ya mandó los negocios y propuestas enmascarados (`masked`). Si resulta que hay sesión
  // (se entró en otra pestaña), se vuelven a pedir completos sin tocar el resto del estado.
  const masked = run?.masked === true;
  useEffect(() => {
    if (signedIn !== true || !masked) return;
    let ignore = false;
    fetch("/api/explore", { cache: "no-store" })
      .then(async (response) => (response.ok ? ((await response.json()) as ExploreRun) : null))
      .then((data) => {
        if (ignore || !data) return;
        setRun((prev) => (prev ? { ...prev, leads: prev.leads ? data.leads : null, proposals: prev.proposals ? data.proposals : null, masked: data.masked === true } : prev));
      })
      .catch(() => {});
    return () => { ignore = true; };
  }, [signedIn, masked]);
  const [partials, setPartials] = useState<Partial<Record<ExploreStep, LivePartial>>>({});
  const inFlight = useRef(false);
  // Paso que la vista debe seguir (en curso o fallido) y si la ficha recién terminada todavía se está mostrando.
  const active = useRef<ExploreStep | null>(null);
  const holding = useRef(false);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(holdTimer.current), []);

  // Móvil: los pasos son una tira con scroll horizontal; el paso a la vista queda visible en la tira.
  const stepsRef = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const list = stepsRef.current;
    const current = list?.querySelector<HTMLElement>('[aria-current="step"]');
    if (!list || !current || list.scrollWidth <= list.clientWidth) return;
    const box = list.getBoundingClientRect();
    const item = current.getBoundingClientRect();
    if (item.left < box.left || item.right > box.right) list.scrollLeft += item.left - box.left - 12;
  }, [view, load]);

  useEffect(() => {
    let ignore = false;
    fetch("/api/explore", { cache: "no-store" })
      .then(async (response) => {
        if (ignore) return;
        if (response.status === 404) return setLoad("missing");
        if (!response.ok) return setLoad("error");
        const data = (await response.json()) as ExploreRun;
        if (ignore) return;
        setRun(data);
        const next = nextStep(data);
        // Paso 4 sin correr: se muestra la elección de campaña.
        setView(next === "leads" ? "campaigns" : next ?? "proposals");
        setLoad("ready");
      })
      .catch(() => { if (!ignore) setLoad("error"); });
    return () => { ignore = true; };
  }, [loadAttempt]);

  // Con leads ya buscados la campaña queda fija: es la de esos leads y propuestas.
  const selectedCampaignId = (run?.leads ? run.campaignId : "") || pickedCampaign || run?.campaignId || topCampaign(run?.campaigns ?? null)?.id || "";

  const runStep = useCallback(async (step: ExploreStep, campaignId: string, regenerate = false) => {
    inFlight.current = true;
    active.current = step;
    if (!holding.current) setView(step);
    setRunning(step);
    try {
      const response = await fetch(`/api/explore/${step}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ campaignId: campaignId || undefined, locale, regenerate: regenerate || undefined }),
      });
      if (!response.ok || !response.body) throw new Error("step_failed");
      // NDJSON: {"t"} texto del modelo, {"reset"} descarta lo recibido, {"item"} propuesta lista, {"data"} o {"error"} al final.
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      let raw = "";
      const proposals: ExploreProposal[] = [];
      let data: unknown = null;
      let hidden = false;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        let changed = false;
        for (const line of lines) {
          if (!line) continue;
          const message = JSON.parse(line) as { t?: string; reset?: true; item?: ExploreProposal; data?: unknown; masked?: true; error?: string };
          if (message.error) throw new Error(message.error);
          if (typeof message.t === "string") { raw += message.t; changed = true; }
          else if (message.reset) { raw = ""; changed = true; }
          else if (message.item) { proposals.push(message.item); changed = true; }
          else if ("data" in message) { data = message.data; hidden = message.masked === true; }
        }
        // Un parseo por lote de red, no por delta.
        if (changed) {
          const partial = step === "proposals" ? [...proposals] : parsePartialJson(raw);
          setPartials((prev) => ({ ...prev, [step]: partial }));
        }
      }
      if (data == null) throw new Error("step_failed");
      setRun((prev) => (prev ? { ...prev, [FIELD[step]]: data, ...(step === "leads" ? { campaignId } : {}), ...(hidden ? { masked: true } : {}) } : prev));
      // La ficha terminada queda a la vista HOLD_MS; el paso siguiente arranca ya, de fondo.
      active.current = null;
      clearTimeout(holdTimer.current);
      holding.current = true;
      holdTimer.current = setTimeout(() => {
        holding.current = false;
        if (active.current) setView(active.current);
      }, HOLD_MS);
    } catch (error) {
      // Sin negocios contactables para esa campaña: reintentar repite lo mismo, se vuelve a elegir campaña.
      if (step === "leads" && error instanceof Error && error.message === "no_leads") {
        setErrors((prev) => ({ ...prev, leads: t("noLeadsCampaign") }));
        setCampaignConfirmed(false);
        if (!holding.current) setView("campaigns");
      } else {
        setErrors((prev) => ({ ...prev, [step]: t(error instanceof Error && error.message === "step_timeout" ? "stepTimeout" : "stepError") }));
        if (!holding.current) setView(step);
      }
    } finally {
      inFlight.current = false;
      setPartials((prev) => ({ ...prev, [step]: undefined }));
      setRunning(null);
    }
  }, [locale, t]);

  // Avanza solo: corre el primer paso sin datos, salvo que esté corriendo o haya fallado.
  const pending = run ? nextStep(run) : null;
  const pendingFailed = pending ? Boolean(errors[pending]) : false;
  const [released, setReleased] = useState<ExploreStep | null>(null);
  const awaitingCampaign = pending === "leads" && !campaignConfirmed;
  // El paso 4 ya espera la confirmación de campaña: no suma además el "Continuar".
  const awaitingContinue = manualAdvance && pending !== null && pending !== "research" && pending !== "leads" && pending !== released;
  useEffect(() => {
    if (load !== "ready" || !run || !pending || pendingFailed || running || inFlight.current || awaitingContinue || awaitingCampaign) return;
    const campaignId = pending === "leads" ? selectedCampaignId : run.campaignId;
    void runStep(pending, campaignId);
  }, [load, run, pending, pendingFailed, running, runStep, selectedCampaignId, awaitingContinue, awaitingCampaign]);

  function onConfirmCampaign() {
    clearTimeout(holdTimer.current);
    holding.current = false;
    setErrors((prev) => ({ ...prev, leads: undefined }));
    setCampaignConfirmed(true);
  }

  // Regenerar (solo dev): recalcula el paso a la vista sin caché y vacía los pasos siguientes de esta corrida.
  function onRegenerate() {
    const step = view;
    const index = EXPLORE_STEPS.indexOf(step);
    const later = Object.fromEntries(EXPLORE_STEPS.slice(index + 1).map((next) => [FIELD[next], null]));
    const campaignId = step === "leads" ? selectedCampaignId : step === "proposals" ? run?.campaignId ?? "" : "";
    clearTimeout(holdTimer.current);
    holding.current = false;
    setRun((prev) => (prev ? { ...prev, ...later, ...(index < EXPLORE_STEPS.indexOf("leads") ? { campaignId: "" } : {}) } : prev));
    setErrors({});
    setReleased(null);
    if (index < EXPLORE_STEPS.indexOf("leads")) {
      setPickedCampaign("");
      setCampaignConfirmed(false);
    }
    setEdits({});
    void runStep(step, campaignId, true);
  }

  function onContinue() {
    clearTimeout(holdTimer.current);
    holding.current = false;
    setReleased(pending);
  }

  const linked = Boolean(run?.linked);
  useEffect(() => {
    if (load === "ready" && linked && !pending && !running) void claim();
  }, [load, linked, pending, running, claim]);
  // Solo los textos que cambiaron respecto del borrador generado.
  const changedEdits = (): Record<string, string> => Object.fromEntries((run?.proposals ?? []).flatMap((proposal) => {
    const body = edits[proposal.leadId]?.trim();
    return body && body !== proposal.body ? [[proposal.leadId, body]] : [];
  }));
  // Enviar: reclama con las ediciones y va a las propuestas de la cuenta. Sin sesión guarda las ediciones en la corrida
  // (el reclamo al registrarse o entrar las usa) y pide cuenta. Cualquier otro fallo se muestra, nunca queda mudo.
  async function onSend() {
    if (sending) return;
    setSending(true);
    setSendError("");
    const changes = changedEdits();
    const status = await claim(changes);
    if (status === 200) return router.push("/propuestas");
    if (status === 401) {
      if (Object.keys(changes).length) {
        await fetch("/api/explore", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ edits: changes }) }).catch(() => {});
      }
      setSending(false);
      setSignupReason("send");
      return setSignupOpen(true);
    }
    setSending(false);
    setSendError(t(status === 409 ? "sendError.notReady" : status === 403 ? "sendError.foreign" : "sendError.failed"));
  }

  // Datos del paso 1 corregidos: se vacían los pasos 2-5 y el avance automático los regenera.
  function onProductSaved(product: ExploreProduct, reset: boolean) {
    setRun((prev) => (prev ? { ...prev, product, ...(reset ? { competitors: null, campaigns: null, leads: null, proposals: null, campaignId: "" } : {}) } : prev));
    if (!reset) return;
    setErrors({});
    // El visitante ya pidió regenerar al guardar: el paso 2 arranca solo, sin esperar el "Continuar" del avance manual.
    setReleased("competitors");
    setPickedCampaign("");
    setCampaignConfirmed(false);
    setEdits({});
    setView("competitors");
  }

  function retry(step: ExploreStep) {
    setErrors((prev) => ({ ...prev, [step]: undefined }));
    if (step === "leads" && !campaignConfirmed) setView("campaigns");
  }

  function statusOf(step: ExploreStep): StepStatus {
    if (running === step) return "running";
    if (errors[step]) return "error";
    if (run && run[FIELD[step]] !== null) return "done";
    return "pending";
  }

  if (load !== "ready" || !run) {
    return (
      <main className="grid min-h-dvh place-items-center bg-(--ash-100) px-4 text-(color:--ink)">
        <div className="w-full max-w-md rounded-xl border border-(color:--line) bg-(--paper) p-8 text-center">
          {load === "loading" ? (
            <p role="status" className="flex items-center justify-center gap-2 text-sm text-(color:--muted)"><Loader2 size={16} className="animate-spin" aria-hidden="true" />{t("loading")}</p>
          ) : load === "missing" ? (
            <>
              <h1 className="text-xl font-semibold tracking-tight">{t("empty.title")}</h1>
              <p className="mt-2 text-sm leading-relaxed text-(color:--muted)">{t(signedIn ? "empty.textSignedIn" : "empty.text")}</p>
              <Link href={signedIn ? "/negocios?nuevo=1" : "/"} className="mt-6 inline-flex min-h-11 items-center justify-center rounded-lg bg-(--lime) px-5 text-sm font-semibold text-(color:--ink) hover:bg-(--lime-dark) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(color:--ink)">{t(signedIn ? "empty.ctaSignedIn" : "empty.cta")}</Link>
            </>
          ) : (
            <>
              <p role="alert" className="text-sm text-(color:--ink)">{t("loadError")}</p>
              <button type="button" onClick={() => { setLoad("loading"); setLoadAttempt((n) => n + 1); }} className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-lg border border-(color:--line) bg-(--ash-50) px-4 text-sm font-semibold hover:bg-(--ash-150) focus-visible:outline-2 focus-visible:outline-(color:--ink)"><RotateCcw size={15} aria-hidden="true" />{t("retry")}</button>
            </>
          )}
        </div>
      </main>
    );
  }

  const unlock = () => { setSignupReason("unlock"); setSignupOpen(true); };
  const stepIndex = (step: ExploreStep) => EXPLORE_STEPS.indexOf(step) + 1;
  const lastDone = [...EXPLORE_STEPS].reverse().find((step) => run[FIELD[step]] !== null);
  const failed = EXPLORE_STEPS.find((step) => errors[step]);
  const liveMessage = running
    ? t("live.running", { index: stepIndex(running), step: t(`steps.${running}`) })
    : failed
      ? t("live.error", { index: stepIndex(failed), step: t(`steps.${failed}`) })
      : lastDone ? t("live.done", { index: stepIndex(lastDone), step: t(`steps.${lastDone}`) }) : "";

  const leadsCampaign = run.campaigns?.find((item) => item.id === (run.campaignId || selectedCampaignId)) ?? null;
  const selectedCampaign = run.campaigns?.find((item) => item.id === selectedCampaignId) ?? null;
  const sendProps = {
    edits,
    onEdit: (leadId: string, body: string) => setEdits((prev) => ({ ...prev, [leadId]: body })),
    onSend: () => void onSend(),
    sending,
    sendError,
    signedIn,
  };
  const viewStatus = statusOf(view);
  const partial = viewStatus === "running" ? partials[view] : undefined;
  const record = partial && !Array.isArray(partial) ? partial : null;
  const liveProductCard = view === "research" && record ? liveProduct(record, run) : null;
  const liveCompetitorsCard = view === "competitors" && record ? liveCompetitors(record) : null;
  const liveCampaignsCard = view === "campaigns" && record ? liveCampaigns(record) : null;
  const liveProposals = view === "proposals" && Array.isArray(partial) && partial.length ? partial : null;
  const showContinue = awaitingContinue && !running && !pendingFailed;
  // Regenerar: solo en desarrollo (NODE_ENV se fija en build; en producción el botón no existe). Vale para los 5 pasos.
  const showRegenerate = process.env.NODE_ENV === "development" && run[FIELD[view]] !== null && !running;
  const liveCard = liveProductCard ? <ResearchStep product={liveProductCard} live />
    : liveCompetitorsCard ? <CompetitorsStep data={liveCompetitorsCard} />
    : liveCampaignsCard ? <CampaignsStep campaigns={liveCampaignsCard} selectedId="" onSelect={() => {}} />
    : liveProposals ? <ProposalsStep proposals={liveProposals} leads={run.leads ?? []} {...sendProps} />
    : null;

  return (
    <div className="min-h-dvh bg-(--ash-100) text-(color:--ink) lg:grid lg:grid-cols-[248px_minmax(0,1fr)]">
      <p className="sr-only" aria-live="polite">{liveMessage}</p>
      <aside className="border-b border-(color:--line) bg-(--ash-50) lg:sticky lg:top-0 lg:h-dvh lg:overflow-y-auto lg:border-b-0">
        <div className="px-4 pt-4 lg:px-5 lg:pt-6">
          <div className="flex items-center justify-between gap-3">
            <Link href="/" className="brand" style={{ fontSize: 34 }} aria-label="Leadta">Leadta<span className="brand-period">.</span></Link>
            {signedIn ? (
              <Link href="/negocios" className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium text-(color:--ash-700) hover:bg-(--ash-100) hover:text-(color:--ink) focus-visible:outline-2 focus-visible:outline-(color:--ink)">
                <ArrowLeft size={16} aria-hidden="true" />{t("back")}
              </Link>
            ) : null}
          </div>
          {run.product ? (
            <p className="mt-3 flex min-w-0 items-center gap-2 text-sm font-semibold">
              <Favicon domain={run.product.domain} size={20} plain /><span className="truncate">{run.product.name}</span>
            </p>
          ) : null}
        </div>
        <nav aria-label={t("stepsAria")} className="mt-3 pb-3 lg:mt-5 lg:pb-6">
          <ol ref={stepsRef} className="flex gap-1 overflow-x-auto px-3 lg:flex-col lg:gap-0.5 lg:overflow-visible">
            {EXPLORE_STEPS.map((step, index) => {
              const status = statusOf(step);
              const reachable = status !== "pending";
              return (
                <li key={step} className="shrink-0 lg:shrink">
                  <button
                    type="button"
                    disabled={!reachable}
                    aria-current={view === step ? "step" : undefined}
                    onClick={() => setView(step)}
                    className={`flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left lg:min-h-0 text-[13px] font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-(color:--ink) disabled:cursor-default lg:whitespace-normal ${view === step ? "bg-(--ash-150) text-(color:--ink)" : "text-(color:--ash-700) enabled:hover:bg-(--ash-100)"}`}
                  >
                    <StatusIcon status={status} label={t(`status.${status}`)} />
                    <span>{index + 1}. {t(`steps.${step}`)}</span>
                  </button>
                  {step === "research" && run.product ? (
                    <ProductSummary product={run.product} busy={Boolean(running)} onSaved={onProductSaved} />
                  ) : null}
                  {step === "campaigns" && run.campaigns ? (
                    <ul className="mt-1.5 mb-2 hidden flex-col items-start gap-1 pr-2 pl-9 lg:flex">
                      {run.campaigns.map((campaign) => (
                        <li key={campaign.id} className="max-w-full">
                          <button type="button" onClick={() => { setPickedCampaign(campaign.id); setView("campaigns"); }} aria-pressed={selectedCampaignId === campaign.id} className={`flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors focus-visible:outline-2 focus-visible:outline-(color:--ink) ${selectedCampaignId === campaign.id ? "border-(color:--ash-300) bg-(--paper) font-semibold text-(color:--ink)" : "border-transparent bg-(--ash-100) text-(color:--ash-700) hover:border-(color:--line) hover:text-(color:--ink)"}`}>
                            <span className="truncate">{campaign.name}</span>
                            <span className="text-(color:--muted) tabular-nums">{campaign.fit}%</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ol>
        </nav>
      </aside>

      <main className="min-w-0 px-4 py-6 sm:px-6 lg:px-10 lg:py-10">
        <div className="mx-auto max-w-[1560px]">
          <h1 className="sr-only">{t(`titles.${view}`)}</h1>
          {showContinue || showRegenerate ? (
            <div className="mb-4 flex justify-end gap-2">
              {showRegenerate ? (
                <button type="button" onClick={onRegenerate} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-(color:--line) bg-(--paper) px-4 text-sm font-semibold text-(color:--ink) hover:bg-(--ash-50) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(color:--ink)">
                  <RotateCcw size={15} aria-hidden="true" />{t("regenerate")}
                </button>
              ) : null}
              {showContinue ? (
                <button type="button" onClick={onContinue} className="inline-flex min-h-10 items-center rounded-lg bg-(--lime) px-4 text-sm font-semibold hover:bg-(--lime-dark) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(color:--ink)">{t("continue")}</button>
              ) : null}
            </div>
          ) : null}
          {view === "campaigns" && awaitingCampaign && !running && run.campaigns ? (
            <div className="mb-4 flex flex-col gap-3 rounded-xl border border-(color:--line) bg-(--paper) p-4 sm:flex-row sm:items-center sm:justify-between">
              {errors.leads ? (
                <p role="alert" className="flex items-center gap-2 text-sm text-(color:--ink)"><CircleAlert size={18} className="shrink-0 text-(color:--ash-700)" aria-hidden="true" />{errors.leads}</p>
              ) : (
                <p className="text-sm text-(color:--ash-800)">{t("pickCampaign")}</p>
              )}
              <button type="button" onClick={onConfirmCampaign} disabled={!selectedCampaign} className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-(--lime) px-5 text-sm font-semibold text-(color:--ink) hover:bg-(--lime-dark) disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(color:--ink)">
                <Search size={15} aria-hidden="true" />{t("searchWithCampaign", { campaign: selectedCampaign?.name ?? "" })}
              </button>
            </div>
          ) : null}
          <div>
            {viewStatus === "error" ? (
              <div role="alert" className="flex flex-col items-start gap-3 rounded-xl border border-(color:--line) bg-(--paper) p-6 sm:flex-row sm:items-center sm:justify-between">
                <p className="flex items-center gap-2 text-sm"><CircleAlert size={18} className="text-(color:--ash-700)" aria-hidden="true" />{errors[view]}</p>
                <button type="button" onClick={() => retry(view)} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-(--lime) px-4 text-sm font-semibold hover:bg-(--lime-dark) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(color:--ink)"><RotateCcw size={15} aria-hidden="true" />{t("retry")}</button>
              </div>
            ) : viewStatus === "running" && liveCard ? (
              <div className="space-y-3">
                <p role="status" className="flex items-center gap-2 text-sm text-(color:--muted)">
                  <Loader2 size={16} className="animate-spin text-(color:--ink) motion-reduce:animate-none" aria-hidden="true" />{t(`working.${view}`)}
                </p>
                {liveCard}
              </div>
            ) : viewStatus === "running" && view !== "leads" ? (
              <div role="status" className="flex items-center gap-3 rounded-xl border border-(color:--line) bg-(--paper) p-8 text-sm text-(color:--muted)">
                <Loader2 size={18} className="animate-spin text-(color:--ink)" aria-hidden="true" />{t(`working.${view}`)}
              </div>
            ) : view === "research" && run.product ? (
              <ResearchStep product={run.product} />
            ) : view === "competitors" && run.competitors ? (
              <CompetitorsStep data={run.competitors} />
            ) : view === "campaigns" && run.campaigns ? (
              <CampaignsStep campaigns={run.campaigns} selectedId={selectedCampaignId} onSelect={run.leads ? () => {} : setPickedCampaign} />
            ) : view === "leads" ? (
              <LeadsStep leads={run.leads} campaign={leadsCampaign} loading={viewStatus === "running"} locked={masked} onUnlock={unlock} />
            ) : view === "proposals" && run.proposals ? (
              <ProposalsStep proposals={run.proposals} leads={run.leads ?? []} {...sendProps} />
            ) : (
              // Paso sin datos todavía: nunca un área vacía. Espera el "Continuar" (avance manual) o arranca en un instante.
              <div role="status" className="flex items-center gap-3 rounded-xl border border-(color:--line) bg-(--paper) p-8 text-sm text-(color:--muted)">
                {awaitingContinue && pending === view ? t("waiting") : (
                  <><Loader2 size={18} className="animate-spin text-(color:--ink) motion-reduce:animate-none" aria-hidden="true" />{t(`working.${view}`)}</>
                )}
              </div>
            )}
          </div>
        </div>
      </main>
      {/* Al entrar con una cuenta existente, reclamar con las ediciones antes de salir de la página. */}
      <SignupDialog open={signupOpen} reason={signupReason} onClose={() => setSignupOpen(false)} beforeLeave={() => claim(changedEdits())} />
    </div>
  );
}

function StatusIcon({ status, label }: { status: StepStatus; label: string }) {
  if (status === "done") return <span className="grid size-5 shrink-0 place-items-center rounded-full bg-(--lime-dark) text-(color:--ink)" role="img" aria-label={label}><Check size={12} strokeWidth={3} aria-hidden="true" /></span>;
  if (status === "running") return <Loader2 size={20} className="shrink-0 animate-spin text-(color:--ink) motion-reduce:animate-none" role="img" aria-label={label} />;
  if (status === "error") return <CircleAlert size={20} className="shrink-0 text-(color:--ash-700)" role="img" aria-label={label} />;
  return <Circle size={20} className="shrink-0 text-(color:--ash-400)" role="img" aria-label={label} />;
}
