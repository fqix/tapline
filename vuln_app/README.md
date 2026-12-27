# Intentionally vulnerable Flask app

Local-only security-module testing harness (JWT, OAuth, SQLi, IDOR, XSS).
**Never expose this outside 127.0.0.1.**

## Setup

```sh
# from the repo root (where .venv lives)
.venv/bin/pip install -r vuln_app/requirements.txt
.venv/bin/python vuln_app/vuln.py
```

## Endpoints

| Endpoint | Method | Vulnerability exercised |
|---|---|---|
| `/` | GET | Dashboard linking every demo below (seed accounts, session JWT) |
| `/login` | GET/POST | GET renders a form; POST returns a weak-secret JWT, sets session role |
| `/jwt` | GET | Verify form, prefilled with the session JWT after login |
| `/oauth` | GET | Authorize/token/userinfo buttons + custom `redirect_uri` form |
| `/search` | GET | Search form (results via `/api/search?ui=1`) |
| `/profile`, `/users/<id>` | GET | IDOR profile pages — click any profile, no ownership check |
| `/logout` | GET | Clears the session, back to `/` |
| `/jwt/verify` | POST | Accepts `alg=none`, ignores `exp`, weak secret |
| `/oauth/authorize` | GET | No `state`, implicit-style flow, open redirect via `redirect_uri` |
| `/oauth/token` | GET | Issues fake bearer token from any `code` |
| `/oauth/userinfo` | GET | User profile |
| `/api/users/<id>` | GET | IDOR — no authorization check |
| `/api/search?q=` | GET | SQL injection via string interpolation |
| `/xss?name=` | GET | Reflected XSS (no escaping) |
| `/waf` | GET | WAF bypass demo — raw-vs-decoded path traversal block |
| `/api/waf?p=` | GET | WAF blocks `../`/`<script>` on raw query string; single encoding bypasses |
| `/admin` | GET | Hardcoded secret; role gate bypassable via session |

## Notes

- Every page above sends a shared nav bar, so clicking around generates
  visible traffic. API clients keep the original behaviour: add `ui=1`
  (query or form field) to an API call to get its HTML rendering instead
  of JSON.
- SQLite DB lives at `/tmp/vuln_app.db`; pre-seeded `alice` / `bob`.
- Bind: `127.0.0.1:8000`, no debug. (Not 6000: Firefox bans it as a restricted/X11 port.)

## Security module coverage

Run each Tapline security module against the endpoint(s) below. Modules marked N/A have no dedicated endpoint in `vuln_app` but can still be exercised on any request that carries the relevant credential (e.g. the session cookie set by `/login`).

### Cookie — `/login`, `/`, `/jwt`

| Submodule | Endpoint | What to try |
|---|---|---|
| `cookie.base64-tamper` | `/login` | Tamper with base64 session cookie |
| `cookie.base64url-tamper` | `/login` | Tamper with base64url session cookie |
| `cookie.hex-tamper` | `/login` | Hex-encode cookie value |
| `cookie.url-encoded-tamper` | `/login` | URL-encode cookie value |
| `cookie.json-tamper` | `/login` | JSON-encode cookie value |
| `cookie.jwt-in-cookie` | `/login` | JWT carried in session cookie |
| `cookie.null-byte` | `/login` | Null byte in cookie name/value |
| `cookie.truncation` | `/login` | Truncated cookie |
| `cookie.quoted-string` | `/login` | Quoted-string cookie value |
| `cookie.name-case` | `/login` | Cookie name case variation |
| `cookie.signature-strip` | `/login` | Strip cookie signature |
| `cookie.duplicate-name` | `/login` | Duplicate cookie names |
| `cookie.prefix-confusion` | `/login` | `__Host-` / `__Secure-` prefix confusion |
| `cookie.httponly-strip` | `/login` | Strip HttpOnly |
| `cookie.samesite-strip` | `/login` | Strip SameSite |
| `cookie.domain-override` | `/login` | Domain override |
| `cookie.path-override` | `/login` | Path override |
| `cookie.php-serialized` | `/login` | PHP-serialized cookie |
| `cookie.java-serialized` | `/login` | Java-serialized cookie |

### JWT — `/login`, `/jwt`, `/jwt/verify`

| Submodule | Endpoint | What to try |
|---|---|---|
| `jwt.alg-none-acceptance` | `/jwt/verify` | `alg:none` token accepted |
| `jwt.rs256-to-hs256-confusion` | `/jwt/verify` | RS256→HS256 via public key |
| `jwt.es256-ps256-to-hs256-confusion` | `/jwt/verify` | ES256/PS256→HS256 |
| `jwt.jku-remote-jwks-trust` | `/jwt/verify` | `jku` remote JWKS |
| `jwt.x5u-remote-cert-trust` | `/jwt/verify` | `x5u` remote cert |
| `jwt.kid-path-traversal` | `/jwt/verify` | `kid` path traversal |
| `jwt.kid-known-file` | `/jwt/verify` | `kid` pointing to known file |
| `jwt.stripped-signature` | `/jwt/verify` | Stripped signature + altered claims |
| `jwt.aud-not-validated` | `/jwt/verify` | `aud` not validated |
| `jwt.iss-not-validated` | `/jwt/verify` | `iss` not validated |
| `jwt.exp-nbf-ignored` | `/jwt/verify` | `exp`/`nbf` ignored (app already does this) |
| `jwt.token-without-exp` | `/jwt/verify` | Token without `exp` accepted |
| `jwt.jti-replay` | `/jwt/verify` | `jti` replay |
| `jwt.weak-hs256-secret` | `/login` / `/jwt/verify` | Brute-force `weak-jwt-secret` |
| `jwt.token-in-query-cookie` | `/jwt` | Token accepted in query/cookie |
| `jwt.typ-confusion` | `/jwt/verify` | `typ` confusion |
| `jwt.nested-jwt` | `/jwt/verify` | Nested JWT |

### OAuth 2.0 / OIDC — `/oauth`, `/oauth/authorize`, `/oauth/token`, `/oauth/userinfo`

| Submodule | Endpoint | What to try |
|---|---|---|
| `oauth2_oidc.redirect-uri-path-traversal` | `/oauth/authorize` | `redirect_uri` path traversal |
| `oauth2_oidc.redirect-uri-deceptive-subdomain` | `/oauth/authorize` | Deceptive subdomain |
| `oauth2_oidc.redirect-uri-scheme-port-change` | `/oauth/authorize` | Scheme/port change |
| `oauth2_oidc.redirect-uri-param-pollution` | `/oauth/authorize` | Param pollution |
| `oauth2_oidc.redirect-uri-loose-matching` | `/oauth/authorize` | Loose prefix matching |
| `oauth2_oidc.reusable-authorization-code` | `/oauth/token` | Reuse `code` |
| `oauth2_oidc.long-lived-authorization-code` | `/oauth/token` | Long-lived code |
| `oauth2_oidc.code-other-client-id` | `/oauth/token` | Code with other `client_id` |
| `oauth2_oidc.code-other-redirect-uri` | `/oauth/token` | Code with other `redirect_uri` |
| `oauth2_oidc.code-other-user` | `/oauth/token` | Code used by other user |
| `oauth2_oidc.missing-pkce-public-client` | `/oauth/authorize` | No PKCE on public client |
| `oauth2_oidc.weak-pkce-method` | `/oauth/authorize` | Weak PKCE method |
| `oauth2_oidc.pkce-downgrade` | `/oauth/authorize` | PKCE downgrade |
| `oauth2_oidc.missing-state-login-csrf` | `/oauth/authorize` | Missing `state` (app already omits it) |
| `oauth2_oidc.predictable-reusable-state` | `/oauth/authorize` | Predictable `state` |
| `oauth2_oidc.missing-nonce` | `/oauth/authorize` | Missing `nonce` |
| `oauth2_oidc.id-token-aud-azp-mismatch` | `/oauth/userinfo` | `aud`/`azp` mismatch |
| `oauth2_oidc.id-token-alg-none` | `/oauth/token` | `alg:none` id_token |
| `oauth2_oidc.scope-elevation` | `/oauth/token` | Scope elevation |
| `oauth2_oidc.scope-not-validated-on-resource` | `/oauth/userinfo` | Scope not validated |
| `oauth2_oidc.implicit-flow-enabled` | `/oauth/authorize` | Implicit flow |
| `oauth2_oidc.response-mode-leak` | `/oauth/authorize` | `response_mode` leak |
| `oauth2_oidc.client-auth-none-accepted` | `/oauth/token` | No client auth |
| `oauth2_oidc.client-secret-in-url` | `/oauth/token` | Secret in URL |
| `oauth2_oidc.no-refresh-token-rotation` | `/oauth/token` | No rotation |
| `oauth2_oidc.refresh-token-after-revocation` | `/oauth/token` | Refresh after revocation |
| `oauth2_oidc.refresh-token-reuse-detection` | `/oauth/token` | Refresh reuse |
| `oauth2_oidc.open-redirect-post-logout` | `/oauth/authorize` | Post-logout open redirect |
| `oauth2_oidc.prompt-none-without-session` | `/oauth/authorize` | `prompt=none` without session |
| `oauth2_oidc.max-age-auth-time-ignored` | `/oauth/authorize` | `max_age`/`auth_time` ignored |
| `oauth2_oidc.open-dcr` | `/oauth/authorize` | Open DCR |
| `oauth2_oidc.untrusted-request-request-uri` | `/oauth/authorize` | Untrusted `request`/`request_uri` |

### SAML 2.0 — N/A

No SAML endpoint in `vuln_app`; submodules `saml.*` (unsigned assertion, XSW1–XSW8, comment injection, namespace confusion, NotOnOrAfter ignored, replay, Recipient/Destination, InResponseTo, Audience, Issuer, XXE, billion laughs, IdP redirect, RelayState, weak algorithm, KeyInfo, IdP/SP confusion) apply only if you add a SAML flow.

### WS-Federation — N/A

No WS-Fed endpoint in `vuln_app`; submodules `wsfed.*` (wresult tampering, wctx, wreply open redirect/traversal, unsigned assertion, deserialization, wctx cookie, logout CSRF, allowlist, wfresh/wauth) apply only if you add a WS-Fed flow.

### CAS — N/A

No CAS endpoint in `vuln_app`; submodules `cas.*` (ticket replay, long-lived ticket, login CSRF, service traversal/origin change, pgtUrl SSRF, ticket path traversal, renew ignored, gateway leaks auth, no TLS) apply only if you add a CAS flow.

### SSO chain — `/login`, `/oauth`, `/jwt`

| Submodule | Endpoint | What to try |
|---|---|---|
| `chain.aud-not-validated-across-services` | `/oauth` + `/jwt` | aud across services |
| `chain.id-token-used-as-access-token` | `/oauth/token` | ID token as access token |
| `chain.saml-assertion-as-oidc-token` | `/oauth/token` | SAML as OIDC token |
| `chain.authn-request-to-oidc-endpoint` | `/oauth/authorize` | AuthnRequest to OIDC |
| `chain.cross-tenant-token-acceptance` | `/oauth/token` | Cross-tenant acceptance |
| `chain.role-escalation-via-act-may-act` | `/oauth/token` | `act`/`may_act` escalation |
| `chain.subject-confusion-across-protocols` | `/oauth` + `/jwt` | Subject confusion |
| `chain.logout-not-propagated` | `/logout` | Logout not propagated |
| `chain.insecure-sso-cookies` | `/login` | Insecure SSO cookies |
| `chain.token-exchange-type-confusion` | `/oauth/token` | Token exchange confusion |

### Cross-cutting — all endpoints

| Submodule | Endpoint | What to try |
|---|---|---|
| `common.non-constant-time-signature-compare` | `/jwt/verify` | Timing compare |
| `common.case-insensitive-token-validation` | `/jwt/verify` | Case-insensitive validation |
| `common.duplicate-authorization-headers` | `/login` / `/jwt/verify` | Duplicate Authorization |
| `common.token-accepted-in-multiple-transports` | `/login` / `/jwt/verify` | Header + cookie + query |
| `common.token-existence-enumeration` | `/jwt/verify` | Token existence enumeration |
| `common.cors-with-credentials` | All | `Access-Control-Allow-Origin: *` with credentials |
| `common.cached-token-responses` | `/jwt/verify` | Cached token responses |
| `common.tokens-in-logs-referer` | All | Tokens in Referer |

### WAF bypass — `/waf`, `/api/waf`

| Submodule | Endpoint | What to try |
|---|---|---|
| `security::waf.padding` | `/api/waf` | Padding obfuscation |
| `security::waf.headers` | `/api/waf` | Header obfuscation |
| `security::waf.content-type` | `/api/waf` | Content-Type bypass |
| `security::waf.transfer-encoding` | `/api/waf` | Transfer-Encoding bypass |
| `security::waf.encoding` | `/api/waf` | Double encoding / Unicode |
| `security::waf.protocol` | `/api/waf` | HTTP verb tampering |
| `security::waf.chunked-encoding-bypass` | `/api/waf` | Chunked encoding bypass |

### 401 / 403 bypass — `/admin`, `/login`

| Submodule | Endpoint | What to try |
|---|---|---|
| `security::bypass403.authorization-header-manipulation` | `/admin` | Authorization header manipulation |
| `security::bypass403.path-traversal` | `/admin` | Path traversal |
| `security::bypass403.header-spoofing` | `/admin` | X-Forwarded-For spoofing |
| `security::bypass403.method-override` | `/admin` | Method override |
| `security::bypass403.response-caching-confusion` | `/admin` | Response caching confusion |

## Tips

- Start with `alice / password123` (user) then try escalating to `bob / password456` (admin) to reach `/admin`.
- Every page link generates traffic the Tapline security modules can inspect; add `ui=1` to any API URL to get its HTML rendering.
- The session JWT is set on `/login` and reused by `/jwt` — that cookie/header is the best target for Cookie and JWT modules.
