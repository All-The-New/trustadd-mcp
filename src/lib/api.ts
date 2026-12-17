// packages/trustadd-mcp/src/lib/api.ts
import { textResult, structuredResult, errorResult, type ToolResult } from "./responses.js";
import { readApiKey } from "./auth.js";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

// Lets TrustAdd tell MCP calls from other Node scripts (#804). package.json sits two folders up from src/lib and dist/lib.
const PKG_VERSION: string = (() => {
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    return JSON.parse(readFileSync(join(here, "..", "..", "package.json"), "utf-8")).version ?? "unknown";
  } catch {
    return "unknown";
  }
})();
export const USER_AGENT = `trustadd-mcp/${PKG_VERSION}`;

const DEFAULT_API_BASE = "https://trustadd.com";
const TIMEOUT_MS = 15_000;

function apiBase(): string {
  return process.env.TRUSTADD_API_URL || DEFAULT_API_BASE;
}

function buildHeaders(): Record<string, string> {
  const headers: Record<string, string> = { "User-Agent": USER_AGENT };
  const key = readApiKey();
  if (key) headers.Authorization = `Bearer ${key}`;
  return headers;
}

export async function apiGet(path: string): Promise<{ status: number; data: unknown }> {
  const res = await fetch(`${apiBase()}${path}`, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: buildHeaders(),
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

export function formatError(err: unknown): string {
  if (err instanceof Error && err.name === "TimeoutError") {
    return `TrustAdd API timed out after ${TIMEOUT_MS / 1000}s — try again`;
  }
  return `Request failed: ${err instanceof Error ? err.message : String(err)}`;
}

/** The 429 message, worded for callers with or without an API key. */
export function rateLimitMessage(hasKey: boolean): string {
  return hasKey
    ? "Rate limit exceeded for your API key — retry after the window resets (see X-RateLimit-Reset header)"
    : "Anonymous rate limit exceeded — register a free API key at https://trustadd.com/register for higher limits";
}

function mapStatusToError(status: number, hasKey: boolean): string | null {
  if (status === 400) return "Invalid address format";
  if (status === 404) return null; // caller decides
  if (status === 429) return rateLimitMessage(hasKey);
  if (status === 503) return "TrustAdd API is temporarily unavailable";
  if (status >= 500) return `TrustAdd API error (HTTP ${status})`;
  return null;
}

export interface HandlerOptions {
  /** If true, a 404 returns a textResult({ verdict: 'UNKNOWN' }) instead of an error. Default: false. */
  notFoundReturnsUnknown?: boolean;
  /** If true, a success also carries the answer as `structuredContent` (tools with an output schema). Default: false. */
  structured?: boolean;
}

export const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export async function apiHandler(path: string, opts: HandlerOptions = {}): Promise<ToolResult> {
  const { status, data } = await apiGet(path);
  if (status === 404 && opts.notFoundReturnsUnknown) {
    const unknown = { verdict: "UNKNOWN", message: "No agent found for this address" };
    return opts.structured ? structuredResult(unknown) : textResult(unknown);
  }
  // A report still being built (503 with `degraded`) still names the verdict from the stored score and the
  // Agent's stamp: pass that on as the error text, so the caller can show it and retry (#762).
  if (opts.structured && status === 503 && isPlainObject(data) && data.degraded === true) {
    return errorResult(JSON.stringify(data, null, 2));
  }
  const hasKey = readApiKey() !== undefined;
  const mapped = mapStatusToError(status, hasKey);
  if (mapped) return errorResult(mapped);
  if (status === 404) return errorResult("Not found");
  if (opts.structured) {
    // A tool with an output schema must send an object; anything else is a broken answer, not a result.
    return isPlainObject(data) ? structuredResult(data) : errorResult("TrustAdd API sent an empty or malformed answer");
  }
  return textResult(data);
}
