// Process entry point. All application logic lives in app.js so it can be
// tested without binding a port.
import { fileURLToPath } from "node:url";
import { createApp } from "./app.js";
import { loadEnvFile } from "./env.js";

// Local convenience: meta-integration/.env is read if present, but real
// environment variables always take precedence. .env is gitignored.
loadEnvFile(fileURLToPath(new URL("./.env", import.meta.url)), process.env);

let instance;
try {
  instance = createApp({ env: process.env });
} catch (error) {
  console.error(`Meta Gallery Easier backend failed to start: ${error.message}`);
  process.exit(1);
}

const { app, config } = instance;

for (const warning of config.warnings) console.warn(`Meta backend: ${warning}`);
for (const error of config.errors) console.warn(`Meta backend config: ${error}`);

if (config.production && !config.meta.configured) {
  console.warn("Meta backend: running in production without Meta linking; only status and health endpoints are active.");
}

if (typeof fetch !== "function") {
  console.error("Meta Gallery Easier backend requires Node.js 18+ (global fetch is missing).");
  process.exit(1);
}

const server = app.listen(config.port, () => {
  console.log(`Meta Gallery Easier meta addon listening on port ${config.port}`);
});

function shutdown(signal) {
  console.log(`Received ${signal}, closing server.`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
