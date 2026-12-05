"use client";

import { useSearchParams } from "next/navigation";
import { ProposalsView } from "./proposals-view";
import { SentView } from "./sent-view";

/** Outbox: propuestas listas para enviar (lo que antes era "Mis propuestas") o mensajes enviados (?view=sent). */
export function OutboxView() {
  return useSearchParams().get("view") === "sent" ? <SentView /> : <ProposalsView />;
}
