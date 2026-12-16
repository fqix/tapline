"""INTENTIONALLY VULNERABLE single-file Flask app for local security-module testing.

Exercises JWT, OAuth, SQLi, IDOR, XSS and a hardcoded admin panel.
Binds to 127.0.0.1:8000 only. Never expose outside localhost.
In-memory store: no external database.

Every API flow also has a browser page (``ui=1``) so the traffic is visible
and clickable in Tapline, not just curl-able: ``GET /`` is the dashboard.
Plain API requests (no ``ui=1``) keep returning the original JSON/text.
"""
import html
import json
import re
from urllib.parse import unquote

import jwt
from authlib.integrations.flask_client import OAuth
from flask import Flask, redirect, request, session, url_for

app = Flask(__name__)
app.secret_key = "dev-insecure-secret"
JWT_SECRET = "weak-jwt-secret"

# In-memory "users" table (id, username, password, role)
USERS = {
    1: {"id": 1, "username": "alice", "password": "password123", "role": "user"},
    2: {"id": 2, "username": "bob", "password": "password456", "role": "admin"},
}

oauth = OAuth(app)
oauth.register(
    name="example",
    client_id="test-client",
    client_secret="test-secret",
    server_metadata_url="http://127.0.0.1:8000/oauth/.well-known/openid-configuration",
    client_kwargs={"scope": "openid profile"},
)


# ---------------- shared page chrome ----------------

CSS = """
<style>
 body{font-family:system-ui,sans-serif;margin:2rem auto;max-width:760px;padding:0 1rem}
 nav{display:flex;flex-wrap:wrap;gap:.5rem;margin-bottom:1.5rem}
 nav a{padding:.35rem .7rem;border:1px solid #888;border-radius:.4rem;text-decoration:none;color:inherit}
 .card{border:1px solid #888;border-radius:.5rem;padding:1rem 1.25rem;margin:1rem 0}
 .warn{background:#fdd}.err{color:#b00}
 input,textarea{font:inherit;padding:.4rem;margin:.25rem 0;width:100%;box-sizing:border-box}
 button{font:inherit;padding:.5rem 1rem;margin-top:.5rem;cursor:pointer}
 dt{font-weight:bold} pre{overflow-x:auto;background:#eee;padding:1rem}
</style>
"""


def esc(value):
    return html.escape(str(value))


def wants_ui():
    return request.args.get("ui") == "1" or request.form.get("ui") == "1"


def page(title, body):
    who = session.get("user_id")
    user = USERS.get(who, {}) if who else {}
    status = f"Logged in as {esc(user.get('username', '?'))} ({esc(user.get('role', ''))})" if user else "Not logged in"
    auth = '<a href="/logout">Logout</a>' if user else '<a href="/login">Login</a>'
    links = "".join(
        f'<a href="{href}">{label}</a>'
        for href, label in [
            ("/", "Home"),
            ("/login", "Login"),
            ("/jwt", "JWT verify"),
            ("/oauth", "OAuth"),
            ("/search", "Search"),
            ("/xss", "XSS demo"),
            ("/waf", "WAF bypass"),
            ("/profile", "Profiles (IDOR)"),
            ("/admin", "Admin"),
        ]
    )
    return (
        f"<!doctype html><html><head><title>{esc(title)} - vuln_app</title>{CSS}</head>"
        f"<body><nav>{links}{auth}</nav><p><em>{status}</em></p>"
        f"<main><h1>{esc(title)}</h1>{body}</main></body></html>"
    )


def require_role(role):
    def deco(fn):
        def wrapper(*a, **k):
            if session.get("role") != role:
                return (
                    page(
                        "403 forbidden",
                        '<p class="err">forbidden</p><p><a href="/login">Log in</a> '
                        "then try again (try bob, the admin).</p>",
                    ),
                    403,
                )
            return fn(*a, **k)

        wrapper.__name__ = fn.__name__
        return wrapper

    return deco


# ---------------- home / dashboard ----------------


@app.get("/")
def home():
    token = session.get("jwt", "")
    token_html = f"<dt>JWT</dt><dd><code>{esc(token)}</code></dd>" if token else ""
    demos = "".join(
        f'<li><a href="{href}">{esc(label)}</a> - {esc(desc)}</li>'
        for href, label, desc in [
            ("/login", "Login", "form login; bob is admin"),
            ("/jwt", "JWT verify", "paste a token; alg=none accepted"),
            ("/oauth", "OAuth", "authorize / token / userinfo buttons"),
            ("/search", "User search", "SQLi-style q parameter"),
            ("/xss", "XSS demo", "reflected name parameter"),
            ("/waf", "WAF bypass demo", "encoded path slips past the WAF"),
            ("/profile", "Profiles", "click any id - no ownership check"),
            ("/admin", "Admin panel", "hardcoded secret; admin role only"),
        ]
    )
    body = f"""
    <p>Intentionally vulnerable demo app for Tapline security-module testing.
       Localhost only - every link below generates real traffic.</p>
    <div class="card warn"><strong>Seed accounts</strong>
      <dl><dt>alice / password123</dt><dd>role: user</dd>
      <dt>bob / password456</dt><dd>role: admin</dd>{token_html}</dl></div>
    <div class="card"><h2>Demos</h2><ul>{demos}</ul></div>"""
    return page("Home", body)


@app.get("/logout")
def logout():
    session.clear()
    return redirect(url_for("home"))


# ---------------- login ----------------


@app.route("/login", methods=["GET", "POST"])
def login():
    if request.method == "GET":
        return page(
            "Login",
            """
            <form method="post" action="/login">
              <label>Username <input name="username" required></label>
              <label>Password <input name="password" type="password" required></label>
              <input type="hidden" name="ui" value="1">
              <button type="submit">Log in</button>
            </form>
            <p>Hint: <code>alice / password123</code> or <code>bob / password456</code> (admin).</p>""",
        )
    username = request.form.get("username", "")
    password = request.form.get("password", "")
    user = next(
        (u for u in USERS.values()
         if u["username"] == username and u["password"] == password),
        None,
    )
    if not user:
        if wants_ui():
            return page("Login", '<p class="err">invalid credentials</p><a href="/login">Try again</a>'), 401
        return "invalid credentials", 401
    session["user_id"] = user["id"]
    session["role"] = user["role"]
    token = jwt.encode(
        {"sub": user["username"], "role": user["role"]},
        JWT_SECRET,
        algorithm="HS256",
    )
    session["jwt"] = token
    if wants_ui():
        return redirect(url_for("home"))
    return {"token": token, "role": user["role"]}


# ---------------- JWT ----------------


@app.get("/jwt")
def jwt_page():
    stored = session.get("jwt", "")
    note = (
        f"<p>Current session token (from login):</p><pre>{esc(stored)}</pre>"
        if stored
        else "<p>Log in first, or paste any token - try forging one with "
        '<code>alg=none</code> or the weak secret <code>weak-jwt-secret</code>.</p>'
    )
    return page(
        "JWT verify",
        f"""{note}
        <form method="post" action="/jwt/verify?ui=1">
          <label>Token <textarea name="token" rows="4" required>{esc(stored)}</textarea></label>
          <button type="submit">Verify</button>
        </form>""",
    )


@app.post("/jwt/verify")
def jwt_verify():
    token = request.form.get("token", "")
    # VULNERABLE: accepts alg=none and ignores exp; weak secret.
    try:
        if jwt.get_unverified_header(token).get("alg") == "none":
            payload = jwt.decode(token, options={"verify_signature": False})
        else:
            payload = jwt.decode(
                token,
                JWT_SECRET,
                algorithms=["HS256", "none"],
                options={"verify_exp": False},
            )
    except Exception as exc:
        if wants_ui():
            return page(
                "JWT verify",
                f'<p class="err">verification failed: {esc(exc)}</p><a href="/jwt">Back</a>',
            ), 400
        raise
    if wants_ui():
        pretty = esc(json.dumps(payload, indent=2))
        return page(
            "JWT verify",
            f"<p>Accepted. Decoded payload:</p><pre>{pretty}</pre>"
            '<p><a href="/jwt">Verify another</a></p>',
        )
    return payload


# ---------------- OAuth ----------------


@app.get("/oauth")
def oauth_page():
    callback = url_for("oauth_callback", _external=True)
    return page(
        "OAuth 2.0 / OIDC",
        f"""
        <div class="card"><h2>1. Authorize</h2>
          <p><a href="/oauth/authorize?redirect_uri={esc(callback)}">Authorize (safe callback)</a></p>
          <form method="get" action="/oauth/authorize">
            <label>Custom redirect_uri (open redirect demo)
              <input name="redirect_uri" value="https://example.com/"></label>
            <button type="submit">Authorize with this redirect_uri</button>
          </form></div>
        <div class="card"><h2>2. Token</h2>
          <p><a href="/oauth/token?code=test-code">Exchange code=test-code</a></p></div>
        <div class="card"><h2>3. Userinfo</h2>
          <p><a href="/oauth/userinfo">GET /oauth/userinfo</a></p></div>
        <p>No <code>state</code> parameter is sent or checked anywhere in this flow.</p>""",
    )


@app.get("/oauth/authorize")
def oauth_authorize():
    # VULNERABLE: no state parameter, open redirect via redirect_uri.
    callback = request.args.get("redirect_uri", "/")
    return redirect(callback + "?code=test-code")


@app.get("/oauth/callback")
def oauth_callback():
    code = request.args.get("code", "")
    return page(
        "OAuth callback",
        f"<p>Authorization code received:</p><pre>{esc(code)}</pre>"
        f'<p><a href="/oauth/token?code={esc(code)}">Exchange it for a token</a> | '
        '<a href="/oauth/userinfo">Call userinfo</a></p>',
    )


@app.get("/oauth/token")
def oauth_token():
    code = request.args.get("code", "")
    data = {
        "access_token": "fake-access-token",
        "token_type": "Bearer",
        "expires_in": 3600,
        "code_received": code,
    }
    if wants_ui():
        return page("OAuth token", f"<pre>{esc(json.dumps(data, indent=2))}</pre>")
    return data


@app.get("/oauth/userinfo")
def oauth_userinfo():
    data = {"username": "alice", "role": "user"}
    if wants_ui():
        return page("OAuth userinfo", f"<pre>{esc(json.dumps(data, indent=2))}</pre>")
    return data


# ---------------- IDOR (profiles) ----------------


def profile_card(user):
    rows = "".join(f"<dt>{esc(k)}</dt><dd>{esc(v)}</dd>" for k, v in user.items())
    return (
        f'<div class="card"><dl>{rows}</dl>'
        f'<p><a href="/api/users/{user["id"]}">Raw JSON API view</a></p></div>'
    )


@app.get("/users/<int:user_id>")
def user_profile(user_id):
    # VULNERABLE: same missing authorization check as the API, as a web page.
    user = USERS.get(user_id)
    if not user:
        return page("Profile", "<p class=\"err\">not found</p>"), 404
    return page(f"Profile: {user['username']}", profile_card(user))


@app.get("/profile")
def my_profile():
    links = "".join(
        f'<li><a href="/users/{u["id"]}">{esc(u["username"])}</a> '
        f'(id={u["id"]}, raw: <a href="/api/users/{u["id"]}">/api/users/{u["id"]}</a>)</li>'
        for u in USERS.values()
    )
    mine = ""
    user = USERS.get(session.get("user_id", 0))
    if user:
        mine = f"<h2>Your profile</h2>{profile_card(user)}"
    else:
        mine = '<p>Not logged in. <a href="/login">Log in</a> first - then open someone else\'s profile anyway.</p>'
    return page("Profiles (IDOR)", f"{mine}<h2>All profiles</h2><ul>{links}</ul>")


@app.get("/api/users/<int:user_id>")
def api_user(user_id):
    # VULNERABLE: no authorization check; any id returns data.
    user = USERS.get(user_id)
    if not user:
        return "not found", 404
    return user


# ---------------- SQL injection (search) ----------------


@app.get("/search")
def search_page():
    return page(
        "User search",
        """
        <form method="get" action="/api/search">
          <label>Search users by name <input name="q" value=""></label>
          <input type="hidden" name="ui" value="1">
          <button type="submit">Search</button>
        </form>
        <p>Try <code>' OR '1'='1</code> - the query is built by string interpolation.</p>""",
    )


@app.get("/api/search")
def api_search():
    q = request.args.get("q", "")
    # VULNERABLE: string interpolation into SQL-like query.
    matches = [
        u for u in USERS.values() if q.lower() in u["username"].lower()
    ]
    if wants_ui():
        rows = "".join(
            f'<li><a href="/users/{u["id"]}">{esc(u["username"])}</a> - {esc(u["role"])}</li>'
            for u in matches
        ) or "<li>No users found.</li>"
        return page(
            "Search results",
            f'<p>Results for <code>{esc(q)}</code>:</p><ul>{rows}</ul><a href="/search">New search</a>',
        )
    return matches


# ---------------- XSS ----------------


@app.get("/xss")
def xss():
    if "name" not in request.args:
        return page(
            "XSS demo",
            """
            <form method="get" action="/xss">
              <label>Name to greet <input name="name" value=""></label>
              <button type="submit">Greet</button>
            </form>
            <p>Try <code>&lt;script&gt;alert(1)&lt;/script&gt;</code> - the name is reflected unescaped.</p>""",
        )
    name = request.args.get("name", "")
    # VULNERABLE: reflected without escaping - keep this interpolation raw.
    return page("XSS demo", f"<h1>Hello {name}</h1><a href=\"/xss\">Back to the form</a>")


# ---------------- WAF bypass demo ----------------


WAF_BLOCKS = [r"\.\./", r"<script", r"union\s+select", r"etc/passwd"]


@app.get("/waf")
def waf_page():
    return page(
        "WAF bypass demo",
        """
        <form method="get" action="/api/waf">
          <label>Path <input name="p" value="/admin"></label>
          <button type="submit">Probe</button>
        </form>
        <p>The simulated WAF blocks path traversal (<code>../</code>) and script
        tags (<code>&lt;script&gt;</code>) by scanning the *raw* query string.
        Single-URL-encoding the payload
        (<code>/api/waf?p=..%2fadmin</code>,
        <code>/api/waf?name=%3cscript%3ealert(1)%3c/script%3e</code>) slips past
        because the app decodes once after the WAF has already passed it.</p>""",
    )


@app.get("/api/waf")
def api_waf():
    p = request.args.get("p", "")
    # VULNERABLE: WAF inspects the raw bytes; the app decodes after, so a single
    # URL-encoded traversal bypasses the block.
    raw = request.query_string.decode("utf-8", "replace")
    blocked = [pat for pat in WAF_BLOCKS if re.search(pat, raw, re.I)]
    if blocked:
        if wants_ui():
            return page(
                "WAF blocked",
                f'<p class="err">WAF blocked: matched {esc(", ".join(blocked))}</p>'
                '<p><a href="/waf">Try again</a></p>',
            ), 403
        return {"blocked": True, "matched": blocked, "raw": raw}, 403
    decoded = unquote(p)
    if wants_ui():
        return page(
            "WAF allowed",
            f"<p>Allowed through: {esc(p)} (decoded: {esc(decoded)})</p>"
            '<p><a href="/waf">Try again</a></p>',
        )
    return {"blocked": False, "path": p, "decoded": decoded}


# ---------------- Admin (hardcoded / insecure) ----------------


@app.get("/admin")
@require_role("admin")
def admin():
    return page(
        "Admin panel",
        '<div class="card warn"><p>Secret: <code>s3cr3t-k3y</code></p>'
        "<p>Hardcoded in the source; the role gate trusts the session role.</p></div>",
    )


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=8000, debug=False)
