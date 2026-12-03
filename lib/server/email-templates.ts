import { LEADTA_WHATSAPP } from "@/lib/plans";
import { cleanMailLabel } from "@/lib/teams";
import { getTranslator, localizedPath, type Locale } from "./locale";

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character] || character);
}

const button = (href: string, label: string) =>
  `<a href="${escapeHtml(href)}" style="display:inline-block;background:#c9e94f;color:#202320;padding:12px 20px;border-radius:6px;text-decoration:none;font-weight:700">${label}</a>`;

export function renderVerificationEmail(input: { name?: string; locale: Locale; origin: string; token: string }) {
  const t = getTranslator(input.locale, "Email");
  const url = new URL(localizedPath(input.locale, "/verificar"), input.origin);
  url.searchParams.set("token", input.token);
  const greeting = t(input.name ? "verifyGreetingNamed" : "verifyGreeting", { name: input.name ?? "" });
  const htmlGreeting = t(input.name ? "verifyGreetingNamed" : "verifyGreeting", { name: escapeHtml(input.name ?? "") });
  const intro = t("verifyIntro");
  const expiration = t("verifyExpiration");
  return {
    url: url.toString(),
    subject: t("verifySubject"),
    text: `${greeting}\n\n${intro}\n\n${url}\n\n${expiration}`,
    html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:32px auto;color:#202320;line-height:1.6"><p>${htmlGreeting}</p><p>${intro}</p><p>${button(url.toString(), t("verifyButton"))}</p><p style="color:#676e67;font-size:14px">${expiration}</p></div>`,
  };
}

export function renderPasswordResetEmail(input: { name?: string; locale: Locale; origin: string; token: string }) {
  const t = getTranslator(input.locale, "Email");
  const url = new URL(localizedPath(input.locale, "/restablecer"), input.origin);
  url.searchParams.set("token", input.token);
  const greeting = t(input.name ? "resetGreetingNamed" : "resetGreeting", { name: input.name ?? "" });
  const htmlGreeting = t(input.name ? "resetGreetingNamed" : "resetGreeting", { name: escapeHtml(input.name ?? "") });
  const intro = t("resetIntro");
  const expiration = t("resetExpiration");
  return {
    subject: t("resetSubject"),
    text: `${greeting}

${intro}

${url}

${expiration}`,
    html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:32px auto;color:#202320;line-height:1.6"><p>${htmlGreeting}</p><p>${intro}</p><p>${button(url.toString(), t("resetButton"))}</p><p style="color:#676e67;font-size:14px">${expiration}</p></div>`,
  };
}

export function renderWelcomeEmail(locale: Locale) {
  const t = getTranslator(locale, "Email");
  const demoUrl = `https://wa.me/${LEADTA_WHATSAPP}?text=${encodeURIComponent(t("welcomeDemoMessage"))}`;
  const paragraphs = [t("welcomeP1"), t("welcomeP2"), t("welcomeP3"), t("welcomeP4")];
  const signoff = [t("welcomeSignoff"), t("welcomeSignature")];
  return {
    subject: t("welcomeSubject"),
    text: [...paragraphs.flatMap((p) => [p, ""]), ...signoff, "", `${t("welcomeCta")}: ${demoUrl}`].join("\n"),
    html: [...paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`), `<p>${signoff.map(escapeHtml).join("<br>")}</p>`, `<p>${button(demoUrl, escapeHtml(t("welcomeCta")))}</p>`].join(""),
  };
}

export const renderFeedbackHtml = escapeHtml;

export function renderFeedbackThanksEmail(locale: Locale, credits: number) {
  const t = getTranslator(locale, "Email");
  const paragraphs = [t("feedbackThanksP1"), t("feedbackThanksP2", { credits }), t("feedbackThanksP3")];
  const signoff = [t("feedbackThanksSignoff"), t("welcomeSignature")];
  return {
    subject: t("feedbackThanksSubject"),
    text: [...paragraphs.flatMap((p) => [p, ""]), ...signoff].join("\n"),
    html: [...paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`), `<p>${signoff.map(escapeHtml).join("<br>")}</p>`].join(""),
  };
}

const weeklyReportCopy = {
  es: { subject: "Tu reporte semanal de Lead Suite", greeting: "Hola", greetingNamed: "Hola {name}", intro: "Así te fue la semana del {week}:", contacts: "Contactos", leads: "Leads contactados", replyRate: "Tasa de respuesta", pending: "Seguimientos pendientes", suggestions: "Sugerencias", cta: "Abrir Lead Suite" },
  en: { subject: "Your Lead Suite weekly report", greeting: "Hi", greetingNamed: "Hi {name}", intro: "Here's how the week of {week} went:", contacts: "Contacts", leads: "Leads contacted", replyRate: "Reply rate", pending: "Pending follow-ups", suggestions: "Suggestions", cta: "Open Lead Suite" },
} as const;

export const receiptCopy = {
  es: { subject: "Tu suscripción a Leadta está activa", greeting: "Hola", greetingNamed: "Hola {name}", thanks: "¡Gracias por suscribirte a Leadta! Tu pago fue aprobado y tus créditos ya están disponibles.", receipt: "Recibo", customer: "Cliente", attached: "Adjuntamos tu recibo en PDF.", plan: "Plan", credits: "Créditos acreditados", amount: "Monto", date: "Fecha", reference: "Referencia", renewal: "La suscripción se renueva automáticamente cada mes. Podés cancelarla cuando quieras desde tu cuenta.", cta: "Ir a Leadtita", help: "Cualquier duda, respondé a este correo o escribinos a support@leadta.app.", signoff: "Un abrazo,", signature: "El equipo de Leadta" },
  en: { subject: "Your Leadta subscription is active", greeting: "Hi", greetingNamed: "Hi {name}", thanks: "Thank you for subscribing to Leadta! Your payment was approved and your credits are ready.", receipt: "Receipt", customer: "Customer", attached: "Your receipt is attached as a PDF.", plan: "Plan", credits: "Credits added", amount: "Amount", date: "Date", reference: "Reference", renewal: "Your subscription renews automatically every month. You can cancel any time from your account.", cta: "Go to Leadtita", help: "Any questions, reply to this email or write to support@leadta.app.", signoff: "Best,", signature: "The Leadta team" },
} as const;

/** Confirmation + receipt + thanks for an approved subscription charge. */
export function renderSubscriptionReceiptEmail(input: { locale: Locale; origin: string; name?: string; planName: string; credits: number; amount: string; date: string; reference: string }) {
  const c = receiptCopy[input.locale === "en" ? "en" : "es"];
  const url = new URL(localizedPath(input.locale, "/leadtita"), input.origin).toString();
  const greeting = input.name ? c.greetingNamed.replace("{name}", input.name) : c.greeting;
  const rows: [string, string][] = [[c.plan, input.planName], [c.credits, String(input.credits)], [c.amount, input.amount], [c.date, input.date], [c.reference, input.reference]];
  return {
    subject: c.subject,
    text: [`${greeting},`, "", c.thanks, "", `${c.receipt}:`, ...rows.map(([k, v]) => `${k}: ${v}`), "", c.attached, c.renewal, "", `${c.cta}: ${url}`, "", c.help, "", c.signoff, c.signature].join("\n"),
    html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:32px auto;color:#202320;line-height:1.6"><p>${escapeHtml(greeting)},</p><p>${escapeHtml(c.thanks)}</p><p style="font-weight:700;margin-bottom:4px">${escapeHtml(c.receipt)}</p><table style="border-collapse:collapse;margin:0 0 16px">${rows.map(([k, v]) => `<tr><td style="padding:4px 16px 4px 0;color:#676e67">${escapeHtml(k)}</td><td style="padding:4px 0;font-weight:700">${escapeHtml(v)}</td></tr>`).join("")}</table><p style="color:#676e67;font-size:14px">${escapeHtml(c.attached)} ${escapeHtml(c.renewal)}</p><p>${button(url, escapeHtml(c.cta))}</p><p style="color:#676e67;font-size:14px">${escapeHtml(c.help)}</p><p>${escapeHtml(c.signoff)}<br>${escapeHtml(c.signature)}</p></div>`,
  };
}

export type WeeklyEmailSection = { businessName: string; summary: string; suggestions: string[]; contacts: number; leads: number; replyRate: number; pendingFollowUps: number };

/** Un email por cuenta: una sección por negocio (el nombre solo se muestra si hay más de una o la sección trae nombre). */
export function renderLeadSuiteWeeklyReportEmail(input: { locale: Locale; origin: string; name?: string; weekStart: string; sections: WeeklyEmailSection[] }) {
  const c = weeklyReportCopy[input.locale === "en" ? "en" : "es"];
  const url = new URL(localizedPath(input.locale, "/lead-suite"), input.origin).toString();
  const greeting = input.name ? c.greetingNamed.replace("{name}", input.name) : c.greeting;
  const intro = c.intro.replace("{week}", input.weekStart.slice(0, 10));
  const blocks = input.sections.map((section) => {
    const stats: [string, string][] = [[c.contacts, String(section.contacts)], [c.leads, String(section.leads)], [c.replyRate, `${Math.round(section.replyRate * 100)}%`], [c.pending, String(section.pendingFollowUps)]];
    const text = [...(section.businessName ? [section.businessName.toUpperCase()] : []), section.summary, "", ...stats.map(([k, v]) => `${k}: ${v}`), "", `${c.suggestions}:`, ...section.suggestions.map((suggestion) => `- ${suggestion}`)].join("\n");
    const html = `<div style="margin:0 0 24px">${section.businessName ? `<h2 style="font-size:16px;margin:0 0 8px">${escapeHtml(section.businessName)}</h2>` : ""}<p style="margin:0 0 8px">${escapeHtml(section.summary)}</p><table style="border-collapse:collapse;margin:8px 0">${stats.map(([k, v]) => `<tr><td style="padding:4px 16px 4px 0;color:#676e67">${escapeHtml(k)}</td><td style="padding:4px 0;font-weight:700">${escapeHtml(v)}</td></tr>`).join("")}</table><p style="font-weight:700;margin-bottom:4px">${escapeHtml(c.suggestions)}</p><ul style="padding-left:20px;margin-top:0">${section.suggestions.map((suggestion) => `<li>${escapeHtml(suggestion)}</li>`).join("")}</ul></div>`;
    return { text, html };
  });
  return {
    subject: c.subject,
    text: [`${greeting},`, "", intro, "", blocks.map((block) => block.text).join("\n\n"), "", `${c.cta}: ${url}`].join("\n"),
    html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:32px auto;color:#202320;line-height:1.6"><p>${escapeHtml(greeting)},</p><p>${escapeHtml(intro)}</p>${blocks.map((block) => block.html).join("")}<p>${button(url, escapeHtml(c.cta))}</p></div>`,
  };
}

const teamInviteCopy = {
  es: { subject: "Te invitaron al equipo de {business} en Leadta", intro: "{inviter} te invitó a unirte al equipo de {business} en Leadta como {role}.", introAnon: "Te invitaron a unirte al equipo de {business} en Leadta como {role}.", admin: "administrador", seller: "vendedor", cta: "Unirme al equipo", expiry: "La invitación vence en 7 días y se puede usar una sola vez.", ignore: "Si no esperabas este correo, podés ignorarlo." },
  en: { subject: "You were invited to {business}'s team on Leadta", intro: "{inviter} invited you to join {business}'s team on Leadta as {role}.", introAnon: "You were invited to join {business}'s team on Leadta as {role}.", admin: "admin", seller: "seller", cta: "Join the team", expiry: "The invitation expires in 7 days and can be used once.", ignore: "If you were not expecting this email, you can ignore it." },
} as const;

/** Mail de invitación a un equipo: `url` ya trae el token (/teams/join?token=...). */
export function renderTeamInviteEmail(input: { locale: Locale; businessName: string; inviterName?: string; role: "admin" | "seller"; url: string }) {
  const c = teamInviteCopy[input.locale === "en" ? "en" : "es"];
  const values = { business: cleanMailLabel(input.businessName), inviter: cleanMailLabel(input.inviterName), role: c[input.role] };
  // Una sola pasada con función: los valores no se reinterpretan ("$&", "{inviter}" dentro de un nombre) ni se expanden entre sí.
  const fill = (template: string) => template.replace(/\{(business|inviter|role)\}/g, (_match, key: keyof typeof values) => values[key]);
  const intro = fill(values.inviter ? c.intro : c.introAnon);
  return {
    subject: fill(c.subject),
    text: [intro, "", `${c.cta}: ${input.url}`, "", c.expiry, c.ignore].join("\n"),
    html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:32px auto;color:#202320;line-height:1.6"><p>${escapeHtml(intro)}</p><p>${button(input.url, escapeHtml(c.cta))}</p><p style="color:#676e67;font-size:14px">${escapeHtml(c.expiry)} ${escapeHtml(c.ignore)}</p></div>`,
  };
}
