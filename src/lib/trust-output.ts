// packages/trustadd-mcp/src/lib/trust-output.ts
// Structured output for the trust tools (#762): each returns the TrustAdd API's JSON as
// `structuredContent` beside today's JSON text, plus the Agent's live Trust Stamp links. The
// schemas name the fields a client can rely on and let every other field through, so a new API
// field never makes a call fail validation.
import { z } from "zod";

/** The live Trust Stamp of the exact Agent the API resolved. */
export const StampSchema = z
  .looseObject({
    agentId: z.string().describe("The Agent TrustAdd resolved; the stamp and page are keyed on it"),
    imageUrl: z.string().describe("Live stamp image (SVG). Always shows the current verdict, at most about an hour behind"),
    pngUrl: z.string().describe("The same stamp as PNG, for apps that don't show SVG"),
    pageUrl: z.string().describe("The Agent's page on trustadd.com; wrap the image in a link to it"),
  })
  .describe("The Agent's Trust Stamp: show imageUrl linked to pageUrl beside the verdict");

const Verdict = z
  .string()
  .describe("VERIFIED, TRUSTED, BUILDING, INSUFFICIENT, FLAGGED, or UNKNOWN (not yet scored or not found)");

/** lookup_agent: `/api/v1/trust/{address}/exists`. */
export const LookupOutput = z.looseObject({
  found: z.boolean().optional().describe("Whether TrustAdd has indexed an Agent at this address"),
  name: z.string().nullable().optional(),
  verdict: Verdict,
  stamp: StampSchema.optional(),
});

/** check_agent_trust: `/api/v1/trust/{address}` (Quick Check). Not found: only `verdict` UNKNOWN and `message`. */
export const QuickCheckOutput = z.looseObject({
  verdict: Verdict,
  score: z.number().optional().describe("TrustAdd Score, 0-100"),
  name: z.string().nullable().optional(),
  address: z.string().optional(),
  chainId: z.number().nullable().optional(),
  message: z.string().optional(),
  stamp: StampSchema.optional(),
});

/** get_trust_report: `/api/v1/trust/{address}/report`. Not found: only `verdict` UNKNOWN and `message`. */
export const TrustReportOutput = z.looseObject({
  verdict: Verdict.optional().describe("Present only when no Agent was found (UNKNOWN); otherwise see trustRating.verdict"),
  agent: z.looseObject({ id: z.string().optional() }).optional(),
  trustRating: z.looseObject({ score: z.number().optional(), verdict: Verdict.optional() }).optional(),
  message: z.string().optional(),
  stamp: StampSchema.optional(),
});
