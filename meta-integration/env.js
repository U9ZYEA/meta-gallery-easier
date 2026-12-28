// Zero-dependency .env loader for local runs. Host environments should set
// variables directly; existing process.env values always win over the file.
import { existsSync, readFileSync } from "node:fs";

const KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Parses KEY=VALUE lines. Supports comments, blank lines, optional leading
 * "export ", and single/double quoted values. Does not expand variables.
 * @returns {Record<string, string>}
 */
export function parseEnvFile(text) {
  const values = {};
  if (typeof text !== "string") return values;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    const [, key, rest] = match;
    if (!KEY_PATTERN.test(key)) continue;
    let value = rest.trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
      if (rest.trim().startsWith('"')) value = value.replace(/\\n/g, "\n").replace(/\\r/g, "\r");
    } else {
      // Unquoted values end at an inline comment introduced by whitespace + '#'.
      const hash = value.search(/\s#/);
      if (hash !== -1) value = value.slice(0, hash).trim();
    }
    values[key] = value;
  }
  return values;
}

/**
 * Loads a .env file into target without overwriting already-set variables.
 * Missing file is not an error.
 */
export function loadEnvFile(filePath, target = process.env) {
  if (!existsSync(filePath)) return { loaded: false, keys: [] };
  let text;
  try {
    text = readFileSync(filePath, "utf8");
  } catch {
    return { loaded: false, keys: [] };
  }
  const parsed = parseEnvFile(text);
  const applied = [];
  for (const [key, value] of Object.entries(parsed)) {
    if (target[key] !== undefined) continue;
    target[key] = value;
    applied.push(key);
  }
  return { loaded: true, keys: applied };
}
