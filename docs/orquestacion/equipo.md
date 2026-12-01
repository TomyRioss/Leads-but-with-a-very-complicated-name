# Equipo Team Conveyor (leadta)

- Fecha: 2026-11-30
- Protocolo: docs/orquestacion/protocolo.md
- main: C:/Users/Pc/Documents/Codex/2026-11-06/amigo/leadta (selector `path:C:/Users/Pc/Documents/Codex/2026-11-06/amigo/leadta`)
- dev: C:/Users/Pc/Documents/Codex/2026-11-06/amigo/leadta-dev (selector `path:C:/Users/Pc/Documents/Codex/2026-11-06/amigo/leadta-dev`)
- Dev server :3100: terminal DEV-3100 `term_acc5a162-ceff-4fbb-a157-bdc15c8c535b`, comando `set PORT=3100&& npm run dev` (el bridge ignora `-p`; usa env PORT) (PocketBase de producción)
- Modelo workers: claude-sonnet-5-5, effort medium

## Regla de esta sesión

Entrega = commit en `dev` + `git push origin dev`. Sin `merge --ff-only` a main ni `push origin main`. main solo por orden explícita del usuario de deploy a producción.

## Orquestadores

| ORQ | Handle | Run | Bloque |
|---|---|---|---|
| ORQ-1 | term_4a667d11-a09c-498f-b8c1-7cc35873e59a | run_1a3524cb44a1 | W01–W13 |

## Workers

| Worker | Handle | ORQ |
|---|---|---|
| W01 | term_e77b0db5-12a7-4325-9425-170b24cd4ea7 | ORQ-1 |
| W02 | term_8ef9a2a3-1e1a-440c-90ef-d405d118c1c2 | ORQ-1 |
| W03 | term_f50103ba-3a35-4e68-aee9-26d1189ccb40 | ORQ-1 |
| W04 | term_a94d9ee2-f2b8-43f1-9410-57162015dcae | ORQ-1 |
| W05 | term_320c0088-2a76-4560-88f5-4db5a1939780 | ORQ-1 |
| W06 | term_683d5e01-81a2-4a2d-8cc9-4068d73fd75e | ORQ-1 |
| W07 | term_d5dbf5cb-3d9d-4c7c-b467-b98adb3308f1 | ORQ-1 |
| W08 | term_f74ed736-af6c-45ea-9cb3-2c4eba129b7a | ORQ-1 |
| W09 | term_ec2d7612-c505-4c24-b51c-fbf000846a5e | ORQ-1 |
| W10 | term_b0bea381-edb7-4a22-8930-2d4aaa6cd131 | ORQ-1 |
| W11 | term_663e3a7b-9e77-4250-83ac-436d5d2c649f | ORQ-1 |
| W12 | term_3d2179fb-dc11-4dc4-ae2d-3b4c62d9fcbb | ORQ-1 |
| W13 | term_7a989a24-da00-45fa-826c-7aff34e38c84 | ORQ-1 |

## Fuera del equipo (main)

- term_fbc4838d-11f6-42fb-89ba-6e229016fc75: next-server (main)
- term_39be8331-ff4b-4af0-a152-03ea9b17ecd7: Claude Code "Error de prerender en /[locale]/historial" (main, no movible)
- term_8b0dee29-a6c7-4112-bc5c-71f138595507: Claude Code (main, no movible)
- term_52db525e-f870-4d28-9ce2-3dd2b90b6e2e: Claude Code (main, no movible)
