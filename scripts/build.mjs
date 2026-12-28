#!/usr/bin/env node
// Production build: bundles frontend JS + CSS into dist/ with minified assets.
import { build } from "esbuild";
import { cp, mkdir, rm, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const DIST = resolve(ROOT, "dist");

function normalizeApiBase(raw) {
  const value = (raw || "").trim();
  if (!value) return "";
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`MGE_API_BASE_URL is not a valid URL: ${value}`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("MGE_API_BASE_URL must use http:// or https://");
  }
  return parsed.toString().replace(/\/+$/, "");
}

async function main() {
  const apiBaseUrl = normalizeApiBase(process.env.MGE_API_BASE_URL);
  await rm(DIST, { recursive: true, force: true });
  await mkdir(resolve(DIST, "assets"), { recursive: true });

  const [js, css] = await Promise.all([
    build({
      entryPoints: [resolve(ROOT, "src/main.js")],
      bundle: true,
      minify: true,
      format: "esm",
      target: ["es2020"],
      outfile: resolve(DIST, "assets/app.js"),
      legalComments: "none",
      metafile: true,
      logLevel: "warning"
    }),
    build({
      entryPoints: [resolve(ROOT, "src/styles/main.css")],
      bundle: true,
      minify: true,
      outfile: resolve(DIST, "assets/app.css"),
      metafile: true,
      logLevel: "warning"
    })
  ]);

  const sourceHtml = await readFile(resolve(ROOT, "index.html"), "utf8");
  const builtHtml = sourceHtml
    .replace('href="src/styles/main.css"', 'href="assets/app.css"')
    .replace('src="src/main.js"', 'src="assets/app.js"');
  await writeFile(resolve(DIST, "index.html"), builtHtml, "utf8");

  const configSource = `window.__MGE_CONFIG__ = ${JSON.stringify({ apiBaseUrl })};\n`;
  await writeFile(resolve(DIST, "config.js"), configSource, "utf8");

  for (const extra of ["favicon.svg"]) {
    try {
      await cp(resolve(ROOT, extra), resolve(DIST, extra));
    } catch {
      // Optional asset.
    }
  }
  // GitHub Pages: stop Jekyll from ignoring files.
  await writeFile(resolve(DIST, ".nojekyll"), "", "utf8");

  const kb = (n) => `${(n / 1024).toFixed(1)} kB`;
  console.log("Built dist/");
  console.log(`  assets/app.js   ${kb(js.metafile ? Object.values(js.metafile.outputs)[0].bytes : 0)}`);
  console.log(`  assets/app.css  ${kb(css.metafile ? Object.values(css.metafile.outputs)[0].bytes : 0)}`);
  console.log(`  apiBaseUrl      ${apiBaseUrl || "(empty — local-only mode)"}`);
}

main().catch((error) => {
  console.error(`Build failed: ${error.message}`);
  process.exitCode = 1;
});
