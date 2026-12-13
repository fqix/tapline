# TASKS — Placeholders en wordlists (`src/shared/defaultWordlists.ts`)

- [x] 1. Inventario: `evil.com` (~47 líneas), `target.com`, `example.com` (solo `admin@example.com`, línea 686) y `evil.dtd` (solo línea 300, ya como `http://{{OUT-OF-BAND}}/evil.dtd`). Sin `attacker.com` ni `malicious.com` como dominio (`attacker@evil.com` en GraphQL, línea 561).
- [x] 1b. Preservar (necesarios/de protocolo): `www.w3.org`, `schemas.xmlsoap.org`, `metadata.google.internal`, `127.0.0.1.nip.io`, `127.0.0.1.sslip.io`, `file:///usr/share/xml/entities.dtd` (local).
- [x] 2. Reemplazo en `defaultWordlists.ts`: `evil.com` → `{{OUT-OF-BAND}}`, `target.com` → `{{TARGET-DOMAIN}}`, `example.com` → `{{OUT-OF-BAND}}` (62× OOB, 29× TARGET-DOMAIN tras el cambio; diff 50+/51−). `evil.dtd` línea 300: sin cambio (host ya es `{{OUT-OF-BAND}}`, se conserva `/evil.dtd` como path del payload XXE, sintácticamente válido).
- [x] 2b. Quitar duplicado resultante en `builtin/host-header` (`{{OUT-OF-BAND}}` ×2): rompería `src/test/shared/defaultWordlists.test.ts` (exige words distintos por lista).
- [x] 3. Runtime: `{{TARGET-DOMAIN}}` NO tenía reemplazo (solo existía `{{OUT-OF-BAND}}` en `src/extension/fuzzing.ts`). Cablearlo derivando el hostname de `request.url`, siguiendo el patrón OOB, + test en `fuzz.test.ts`.
- [x] 4. Verificación: grep sin residuales (salvo preservados), `typecheck` OK, tests `fuzz.test.ts` + `defaultWordlists.test.ts` (12/12) y `trafficPanel.test.ts` (7/7), `prettier --check` en los 4 archivos tocados OK. Suite completa no ejecutada (worktree con cambios ajenos sin commitear).
- [x] 5. Entregar diff y notas de riesgo (líneas semánticamente dudosas: `admin@{{OUT-OF-BAND}}`).
    - `evil.com` → `{{OUT-OF-BAND}}` (cors, host-header, open-redirect, cache-poisoning, ssrf, graphql `attacker@…`).
    - `target.com` → `{{TARGET-DOMAIN}}` (ssrf, cors incl. `sub.{{TARGET-DOMAIN}}`, host-header, open-redirect).
    - `evil.dtd`: sin cambio, línea 300 ya era `http://{{OUT-OF-BAND}}/evil.dtd` (host sustituido, filename conservado; XXE válido).
    - Riesgo: sin OOB activo, `{{OUT-OF-BAND}}` se envía literal (comportamiento previo de `applyOobToken`); `{{TARGET-DOMAIN}}` sin URL parseable también queda literal. `admin@{{OUT-OF-BAND}}` (antes `admin@example.com`, lista de credenciales) es el reemplazo más dudoso: revertible en una línea si se prefiere conservar el placeholder de email genérico.
    - Fuera de alcance: el compose manual (`applyOobToken` en `index.ts`) no pasa dominio objetivo; solo se cableó en el fuzzer.
