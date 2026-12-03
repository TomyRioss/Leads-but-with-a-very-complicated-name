"use client";

import { useCallback } from "react";
import { useTranslations } from "next-intl";
import { TEMPLATE_LIMITS } from "@/lib/proposal-templates";
import { useErrorMessage } from "@/app/workspace/workspace-ui";

const OWN_CODES = new Set(["no_business", "limit_reached", "templates_unavailable", "generate_failed"]);

/** Código de error de /api/proposal-templates → texto traducido; los códigos comunes (401, 429, red...) los resuelve Workspace.errors. */
export function useTemplateError() {
  const t = useTranslations("Templates.errors");
  const common = useErrorMessage();
  return useCallback((error: string, status = 0, fallback?: string) => (
    OWN_CODES.has(error) ? t(error, { max: TEMPLATE_LIMITS.perBusiness }) : common(error, status, fallback)
  ), [common, t]);
}
