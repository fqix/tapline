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
