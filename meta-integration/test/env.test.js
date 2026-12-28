import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnvFile, loadEnvFile } from "../env.js";

test("parseEnvFile handles comments, export prefix, quotes and inline comments", () => {
  const parsed = parseEnvFile([
    "# comment",
    "",
    "META_APP_ID=12345",
    "export META_ORG_ID = 98765",
    'META_FRONTEND_URL="https://app.example.com/gallery"',
    "META_SSO_REDIRECT_URI='http://localhost:3000/auth/meta/callback'",
    "PORT=3000 # inline comment",
    "EMPTY=",
    "not a valid line",
    "BAD-KEY=value",
    'ESCAPED="line1\\nline2"'
  ].join("\r\n"));

  assert.deepEqual(parsed, {
    META_APP_ID: "12345",
    META_ORG_ID: "98765",
    META_FRONTEND_URL: "https://app.example.com/gallery",
    META_SSO_REDIRECT_URI: "http://localhost:3000/auth/meta/callback",
    PORT: "3000",
    EMPTY: "",
    ESCAPED: "line1\nline2"
  });
  assert.deepEqual(parseEnvFile(null), {});
});

test("loadEnvFile applies missing keys without overriding real environment", () => {
  const dir = mkdtempSync(join(tmpdir(), "mge-env-"));
  try {
    const file = join(dir, ".env");
    writeFileSync(file, "A=from-file\nB=from-file\nC=from-file\n", "utf8");
    const target = { A: "from-env" };
    const result = loadEnvFile(file, target);
    assert.equal(result.loaded, true);
    assert.deepEqual(result.keys.sort(), ["B", "C"]);
    assert.deepEqual(target, { A: "from-env", B: "from-file", C: "from-file" });

    const missing = loadEnvFile(join(dir, "missing.env"), {});
    assert.deepEqual(missing, { loaded: false, keys: [] });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
