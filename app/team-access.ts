"use client";

import { useEffect, useState } from "react";
import { getSession, type Membership } from "@/lib/client/session";
import { useActiveBusinessId } from "@/app/active-business";
import type { Business } from "@/lib/workspace/types";

export type TeamRole = "owner" | "admin" | "seller";

type Access = { loaded: boolean; kind: "owner" | "member"; memberships: Membership[] };
const INITIAL: Access = { loaded: false, kind: "owner", memberships: [] };

/** Rol en un negocio: sin membresía es dueño; una cuenta member sin membresía conocida se trata como vendedor (lo más restrictivo). */
export function roleIn(access: Pick<Access, "kind" | "memberships">, businessId: string): TeamRole {
  const membership = access.memberships.find((item) => item.businessId === businessId);
  if (membership) return membership.role;
  return access.kind === "member" ? "seller" : "owner";
}

/** Negocios propios más los de los equipos a los que se unió (los que /api/businesses aún no trae se completan con la membresía). */
export function withMemberBusinesses(businesses: Business[], memberships: Membership[]): Business[] {
  const known = new Set(businesses.map((item) => item.id));
  const extra = memberships.filter((item) => !known.has(item.businessId)).map((item): Business => ({
    id: item.businessId, name: item.businessName, domain: "", summary: "", location: "", country: "", headline: "",
    valueProps: [], buyerSearches: [], competitors: [], created: "",
  }));
  return extra.length ? [...businesses, ...extra] : businesses;
}

/**
 * Permisos de la sesión sobre el negocio activo (GET /api/auth/me: user.kind y memberships).
 * El servidor es quien impone las reglas; esto solo oculta lo que el rol no puede usar.
 */
export function useTeamAccess() {
  const [access, setAccess] = useState<Access>(INITIAL);
  const activeId = useActiveBusinessId();
  useEffect(() => {
    let current = true;
    getSession().then((result) => {
      if (!current || !result.user) return;
      setAccess({ loaded: true, kind: result.user.kind === "member" ? "member" : "owner", memberships: result.memberships });
    }, () => undefined);
    return () => { current = false; };
  }, []);
  const role = roleIn(access, activeId);
  const seller = role === "seller";
  return {
    ...access,
    role,
    isSeller: seller,
    /** Equipo del negocio activo: dueño y admin. */
    canManageTeam: !seller,
    /** Planes, créditos y facturación: solo el dueño del negocio. */
    canBilling: role === "owner",
    /** Configurar el negocio y conectar o desconectar integraciones. */
    canManageBusiness: !seller,
    /** Crear negocios: cuentas propias, nunca las que solo son miembro de un equipo. */
    canCreateBusiness: access.kind !== "member",
  };
}
