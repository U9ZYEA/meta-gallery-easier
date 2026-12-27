import express from "express";
import session from "express-session";

const app = express();
const port = Number(process.env.PORT || 3000);
const required = ["META_APP_ID", "META_APP_SECRET", "META_ORG_ID", "META_SSO_REDIRECT_URI", "SESSION_SECRET"];
const missing = required.filter((key) => !process.env[key]);

app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(express.json({ limit: "10kb" }));
app.use(session({
  name: "mge.sid",
  secret: process.env.SESSION_SECRET || "development-only-change-me",
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 24 * 60 * 60 * 1000
  }
}));

const isConfigured = () => missing.length === 0;

function sameOrigin(req, res, next) {
  const origin = req.get("origin");
  if (origin && origin !== `${req.protocol}://${req.get("host")}`) {
    return res.status(403).json({ error: "Cross-origin request blocked." });
  }
  next();
}

app.get("/api/meta/status", (req, res) => {
  res.json({
    configured: isConfigured(),
    linked: Boolean(req.session.meta?.profile),
    profile: req.session.meta?.profile || null,
    note: "Account linking does not grant access to Quest cloud gallery media."
  });
});

app.get("/auth/meta/start", (req, res) => {
  if (!isConfigured()) return res.status(503).send("Meta account linking is not configured.");
  req.session.metaLinkPending = true;
  const query = new URLSearchParams({
    redirect_uri: process.env.META_SSO_REDIRECT_URI,
    organization_id: process.env.META_ORG_ID
  });
  res.redirect(`https://auth.oculus.com/sso/?${query.toString()}`);
});

app.get("/auth/meta/callback", (_req, res) => {
  res.type("html").send(`<!doctype html>
<meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Complete Meta account link</title>
<p id="status">Completing account link…</p>
<script>
(async () => {
  const status = document.getElementById("status");
  try {
    const encoded = location.hash.slice(1);
    if (!encoded) throw new Error("Meta did not return an authorization response.");
    const normalized = encoded.replace(/-/g, "+").replace(/_/g, "/");
    const bytes = Uint8Array.from(atob(normalized), c => c.charCodeAt(0));
    const payload = JSON.parse(new TextDecoder().decode(bytes));
    const response = await fetch("/auth/meta/callback", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Account link failed.");
    location.replace("/");
  } catch (error) {
    status.textContent = error.message;
  }
})();
</script>`);
});

app.post("/auth/meta/callback", sameOrigin, async (req, res) => {
  if (!isConfigured()) return res.status(503).json({ error: "Meta account linking is not configured." });
  if (!req.session.metaLinkPending) return res.status(400).json({ error: "No pending link. Start again." });

  const { code, org_scoped_id: orgScopedId } = req.body || {};
  if (typeof code !== "string" || typeof orgScopedId !== "string" ||
      code.length > 4096 || orgScopedId.length > 256) {
    return res.status(400).json({ error: "Invalid Meta authorization response." });
  }

  req.session.metaLinkPending = false;
  try {
    const body = new URLSearchParams({
      code,
      access_token: `OC|${process.env.META_APP_ID}|${process.env.META_APP_SECRET}`,
      org_scoped_id: orgScopedId
    });
    const tokenResponse = await fetch("https://graph.oculus.com/sso_authorize_code", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body
    });
    if (!tokenResponse.ok) throw new Error("Meta authorization-code exchange failed.");
    const tokenData = await tokenResponse.json();
    if (typeof tokenData.oauth_token !== "string") throw new Error("Meta returned no OAuth token.");

    const profileUrl = new URL("https://graph.oculus.com/me");
    profileUrl.searchParams.set("access_token", tokenData.oauth_token);
    profileUrl.searchParams.set("fields", "id,alias");
    const profileResponse = await fetch(profileUrl);
    if (!profileResponse.ok) throw new Error("Meta profile request failed.");
    const profile = await profileResponse.json();

    req.session.meta = {
      oauthToken: tokenData.oauth_token,
      refreshCode: tokenData.refresh_code || null,
      profile: { id: profile.id || null, alias: profile.alias || null }
    };
    res.json({ ok: true, profile: req.session.meta.profile });
  } catch (error) {
    console.error("Meta account linking error:", error.message);
    res.status(502).json({ error: "Meta account linking failed. Please try again." });
  }
});

app.post("/auth/meta/disconnect", sameOrigin, (req, res) => {
  delete req.session.meta;
  delete req.session.metaLinkPending;
  res.json({ ok: true });
});

app.get("/health", (_req, res) => res.json({ ok: true, metaConfigured: isConfigured() }));
if (missing.length) console.warn(`Meta linking disabled; missing: ${missing.join(", ")}`);
app.listen(port, () => console.log(`Meta Gallery Easier listening on ${port}`));
