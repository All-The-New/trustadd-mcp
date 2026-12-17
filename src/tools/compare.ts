// packages/trustadd-mcp/src/tools/compare.ts
// compare_agents (#995): 2 to 5 addresses side by side over GET /api/v1/compare (#994). Each slot holds what
// check_agent_trust would answer for that address (Trust Stamp included), ranked verdict first with FLAGGED last.
// The answer adds `slotStatus` (ready / unknown / not ready / failed) and a one-line `summary` per slot, so a
// chat app can show the ranking and which slots hold no report without reading HTTP codes.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { apiGet, formatError, isPlainObject, rateLimitMessage } from "../lib/api.js";
import { readApiKey } from "../lib/auth.js";
import { errorResult, structuredResult } from "../lib/responses.js";
import { apiPath } from "../lib/versioning.js";
import { AddressSchema, ChainIdSchema } from "../lib/schemas.js";
import { CompareOutput } from "../lib/trust-output.js";

export const COMPARE_MIN = 2;
export const COMPARE_MAX = 5;

/** Used only if the API's answer has no note of its own; the API's COMPARE_NOTE (server/routes/compare.ts) wins. */
export const FALLBACK_NOTE =
  "Ranked by verdict (VERIFIED, TRUSTED, BUILDING, INSUFFICIENT, UNKNOWN, then FLAGGED last), then by score. " +
  "This ranking is not a payment recommendation.";

export type SlotStatus = "ready" | "unknown" | "not ready" | "failed";

/** The slot's HTTP status in plain words: 200 a report, 404 no Agent found, 503 report still being built, else failed. */
export function slotStatus(status: unknown): SlotStatus {
  if (status === 200) return "ready";
  if (status === 404) return "unknown";
  if (status === 503) return "not ready";
  return "failed";
}

function summaryLine(slot: Record<string, unknown>, state: SlotStatus): string {
  const result = isPlainObject(slot.result) ? slot.result : {};
  const name = typeof result.name === "string" && result.name ? ` (${result.name})` : "";
  const head = `${slot.rank}. ${slot.address}${name}:`;
  const flaggedOwner = result.alsoOwnsFlagged === true ? " — this wallet also owns a FLAGGED Agent" : "";
  if (state === "ready") {
    const score = typeof result.score === "number" ? ` ${result.score}/100` : "";
    const stale = result.stale === true ? " (saved report, refreshing)" : "";
    return `${head} ${result.verdict ?? "UNKNOWN"}${score}${stale}${flaggedOwner}`;
  }
  // Same rule as the API's rankKey: a FLAGGED verdict or a wallet that also owns a FLAGGED Agent ranks with
  // FLAGGED whatever the slot's status; any other slot without a report ranks as UNKNOWN.
  const flagged = result.verdict === "FLAGGED" || result.alsoOwnsFlagged === true;
  const ranked = flagged ? "ranked as FLAGGED" : "ranked as UNKNOWN";
  const stored = result.verdict === "FLAGGED" ? " Stored verdict FLAGGED." : "";
  if (state === "unknown") return `${head} UNKNOWN — no Agent found for this address, ${ranked}.${stored}${flaggedOwner}`;
  if (state === "not ready") {
    const wait = typeof slot.retryAfter === "number" ? ` Ask again in ${slot.retryAfter} s.` : "";
    return `${head} NOT READY — no report yet, ${ranked}.${stored}${wait}${flaggedOwner}`;
  }
  return `${head} FAILED — TrustAdd could not check this address, ${ranked}.${stored}${flaggedOwner}`;
}

/** Adds slotStatus to each slot and a summary list; keeps every field the API sent. */
export function shapeCompare(data: Record<string, unknown>): Record<string, unknown> {
  const results = (Array.isArray(data.results) ? data.results : []).filter(isPlainObject).map((slot) => ({
    rank: slot.rank,
    address: slot.address,
    slotStatus: slotStatus(slot.status),
    ...slot,
  }));
  // Note first, so a client that shows only the start of the text still sees it.
  const out: Record<string, unknown> = {
    note: typeof data.note === "string" && data.note ? data.note : FALLBACK_NOTE,
    count: typeof data.count === "number" ? data.count : results.length,
    summary: results.map((slot) => summaryLine(slot, slot.slotStatus)),
    results,
  };
  for (const [k, v] of Object.entries(data)) if (!(k in out)) out[k] = v;
  return out;
}

export function registerCompareTools(server: McpServer): void {
  server.registerTool(
    "compare_agents",
    {
      description:
        `Compare ${COMPARE_MIN} to ${COMPARE_MAX} AI agent addresses side by side and rank them by trust. ` +
        "Each slot holds what check_agent_trust answers for that address (verdict, score 0-100, flags, confidence) plus `slotStatus`: " +
        "ready (a report), unknown (no Agent found), not ready (report still being built; retryAfter says when to ask again) or failed. " +
        "Ranked by verdict (VERIFIED, TRUSTED, BUILDING, INSUFFICIENT, UNKNOWN, then FLAGGED always last), then by score; " +
        "a slot that is not ready or failed ranks as UNKNOWN unless its stored verdict is FLAGGED (its `result` may still show the stored verdict and score: go by `rank`). `summary` gives one plain line per slot, and `note` says how the ranking works. " +
        "IMPORTANT: the ranking is not a payment recommendation; always show `note` and each slot's status with the ranking. " +
        "role=payee checks each address as a wallet that would be paid, and ranks a wallet that also owns a FLAGGED Agent with FLAGGED. " +
        "A ready slot also carries `stamp`: the live Trust Stamp of the Agent TrustAdd resolved (imageUrl SVG, pngUrl, pageUrl). " +
        "Repeated addresses are dropped. Free; subject to anonymous rate limits — set TRUSTADD_API_KEY for higher quotas.",
      inputSchema: {
        addresses: z
          .array(AddressSchema)
          .min(COMPARE_MIN)
          .max(COMPARE_MAX)
          .describe(`${COMPARE_MIN} to ${COMPARE_MAX} different EVM addresses to compare`),
        chainId: ChainIdSchema.optional(),
        role: z
          .enum(["payee"])
          .optional()
          .describe("payee: treat each address as a wallet you are about to pay"),
      },
      outputSchema: CompareOutput,
    },
    async ({ addresses, chainId, role }) => {
      try {
        // Commas stay literal: the route reads one comma-separated parameter.
        const parts = [`addresses=${addresses.join(",")}`];
        if (chainId !== undefined) parts.push(`chainId=${chainId}`);
        if (role) parts.push(`role=${role}`);
        const { status, data } = await apiGet(`${apiPath("compare", "/compare")}?${parts.join("&")}`);
        if (status === 400) {
          const message = isPlainObject(data) && typeof data.message === "string" ? data.message : null;
          return errorResult(message ? `Invalid request: ${message}` : "Invalid request");
        }
        if (status === 429) return errorResult(rateLimitMessage(readApiKey() !== undefined));
        if (status === 503) return errorResult("TrustAdd API is temporarily unavailable");
        if (status >= 400) return errorResult(`TrustAdd API error (HTTP ${status})`);
        if (!isPlainObject(data) || !Array.isArray(data.results)) {
          return errorResult("TrustAdd API sent an empty or malformed answer");
        }
        return structuredResult(shapeCompare(data));
      } catch (err) {
        return errorResult(formatError(err));
      }
    }
  );
}
