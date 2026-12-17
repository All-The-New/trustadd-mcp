// #995: compare_agents over GET /api/v1/compare. Run through a real McpServer and Client, so the SDK's own
// input and output validation applies.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { registerCompareTools, shapeCompare, slotStatus } from "../../src/tools/compare.js";

const A = "0x3273786c3add9092f3fbf0201013b4532bd780f7";
const B = "0x0000000000000000000000000000000000000001";
const C = "0x538aa4800ae2bd8e90556899514376ab96113a8e";
const D = "0x8004a169fb4a3325136eb29fa0ceb6d2e539a432";
const STAMP = {
  agentId: "5746a2f8-48d9-492f-b037-c2f7ec1e270e",
  imageUrl: "https://trustadd.com/cards/stamp/5746a2f8-48d9-492f-b037-c2f7ec1e270e.svg",
  pngUrl: "https://trustadd.com/cards/stamp/5746a2f8-48d9-492f-b037-c2f7ec1e270e.png",
  pageUrl: "https://trustadd.com/agent/5746a2f8-48d9-492f-b037-c2f7ec1e270e",
};
const NOTE =
  "Ranked by verdict (VERIFIED, TRUSTED, BUILDING, INSUFFICIENT, UNKNOWN, then FLAGGED last), then by score. " +
  "A slot that is not ready or failed ranks as UNKNOWN, and a wallet that also owns a FLAGGED Agent ranks with FLAGGED. " +
  "This ranking is not a payment recommendation.";

const REPLY = {
  count: 4,
  note: NOTE,
  results: [
    { rank: 1, address: A, status: 200, retryAfter: null, result: { address: A, name: "Silverback", verdict: "TRUSTED", score: 61, flags: [], stamp: STAMP } },
    { rank: 2, address: B, status: 404, retryAfter: null, result: { verdict: "UNKNOWN", message: "No agent found for this address" } },
    { rank: 3, address: C, status: 503, retryAfter: 10, result: { degraded: true, verdict: "UNKNOWN", score: null, message: "Not ready in time." } },
    { rank: 4, address: D, status: 500, retryAfter: null, result: { message: "Internal error" } },
  ],
};

let client: Client;
const fetchMock = () => globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
const answer = (status: number, body: unknown) => fetchMock().mockResolvedValueOnce({ status, json: async () => body });
const call = (args: Record<string, unknown>) => client.callTool({ name: "compare_agents", arguments: args }) as Promise<any>;

beforeEach(async () => {
  vi.stubGlobal("fetch", vi.fn());
  const server = new McpServer({ name: "test", version: "0.0.0" });
  registerCompareTools(server);
  const [a, b] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "test-client", version: "0.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.TRUSTADD_API_KEY;
});

describe("compare_agents (#995)", () => {
  it("is listed with an output schema and says the ranking is not a payment recommendation", async () => {
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === "compare_agents")!;
    expect(tool).toBeDefined();
    expect(tool.outputSchema?.type).toBe("object");
    expect(tool.description).toMatch(/not a payment recommendation/);
    expect(tool.description).toMatch(/Trust Stamp/);
    expect(Object.keys((tool.inputSchema as any).properties).sort()).toEqual(["addresses", "chainId", "role"]);
  });

  it("calls /api/v1/compare with the addresses comma-separated, chainId and role", async () => {
    answer(200, REPLY);
    await call({ addresses: [A, B], chainId: 8453, role: "payee" });
    const url = fetchMock().mock.calls[0][0] as string;
    expect(url).toBe(`https://trustadd.com/api/v1/compare?addresses=${A},${B}&chainId=8453&role=payee`);
  });

  it("returns the ranked reply with the note first, each slot's status in plain words and a summary", async () => {
    answer(200, REPLY);
    const result = await call({ addresses: [A, B, C, D] });
    expect(result.isError).toBeFalsy();
    const out = result.structuredContent;
    expect(Object.keys(out)[0]).toBe("note");
    expect(out.note).toBe(NOTE);
    expect(out.results.map((s: any) => s.slotStatus)).toEqual(["ready", "unknown", "not ready", "failed"]);
    expect(out.results[0].result.stamp).toEqual(STAMP);
    expect(out.summary).toEqual([
      `1. ${A} (Silverback): TRUSTED 61/100`,
      `2. ${B}: UNKNOWN — no Agent found for this address, ranked as UNKNOWN.`,
      `3. ${C}: NOT READY — no report yet, ranked as UNKNOWN. Ask again in 10 s.`,
      `4. ${D}: FAILED — TrustAdd could not check this address, ranked as UNKNOWN.`,
    ]);
    // The text is the same answer as JSON, so the note and statuses reach clients without structured output.
    const text = JSON.parse(result.content[0].text);
    expect(text).toEqual(out);
    expect(result.content[0].text).toContain("not a payment recommendation");
  });

  it("names a payee wallet that also owns a FLAGGED Agent", async () => {
    answer(200, {
      count: 2,
      note: NOTE,
      results: [
        { rank: 1, address: A, status: 200, retryAfter: null, result: { verdict: "TRUSTED", score: 70 } },
        { rank: 2, address: B, status: 200, retryAfter: null, result: { verdict: "VERIFIED", score: 90, alsoOwnsFlagged: true } },
      ],
    });
    const result = await call({ addresses: [A, B], role: "payee" });
    expect(result.structuredContent.summary[1]).toBe(`2. ${B}: VERIFIED 90/100 — this wallet also owns a FLAGGED Agent`);
  });

  it("says a not-ready slot with a stored FLAGGED verdict or a FLAGGED-owning wallet ranks as FLAGGED, like the API", async () => {
    answer(200, {
      count: 3,
      note: NOTE,
      results: [
        { rank: 1, address: A, status: 200, retryAfter: null, result: { verdict: "TRUSTED", score: 70 } },
        { rank: 2, address: B, status: 503, retryAfter: 10, result: { degraded: true, verdict: "FLAGGED", score: null } },
        { rank: 3, address: C, status: 503, retryAfter: 10, result: { degraded: true, verdict: "UNKNOWN", score: null, alsoOwnsFlagged: true } },
      ],
    });
    const { summary } = (await call({ addresses: [A, B, C], role: "payee" })).structuredContent;
    expect(summary[1]).toBe(`2. ${B}: NOT READY — no report yet, ranked as FLAGGED. Stored verdict FLAGGED. Ask again in 10 s.`);
    expect(summary[2]).toBe(`3. ${C}: NOT READY — no report yet, ranked as FLAGGED. Ask again in 10 s. — this wallet also owns a FLAGGED Agent`);
  });

  it("refuses fewer than 2 or more than 5 addresses, a bad address and an unknown role before calling the API", async () => {
    for (const args of [{ addresses: [A] }, { addresses: [A, B, C, D, A, B] }, { addresses: [A, "0x123"] }, { addresses: [A, B], role: "payer" }]) {
      const result = await call(args);
      expect(result.isError, JSON.stringify(args)).toBe(true);
    }
    expect(fetchMock()).not.toHaveBeenCalled();
  });

  it("passes the API's 400 message on", async () => {
    answer(400, { message: "Send 2 to 5 different addresses (got 1)" });
    const result = await call({ addresses: [A, A.toUpperCase().replace("0X", "0x")] });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe("Invalid request: Send 2 to 5 different addresses (got 1)");
  });

  it.each([
    [429, /Anonymous rate limit/],
    [503, /temporarily unavailable/],
    [500, /HTTP 500/],
  ])("maps HTTP %i to an error", async (status, re) => {
    answer(status, { message: "x" });
    const result = await call({ addresses: [A, B] });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(re);
  });

  it("treats an answer without results as malformed", async () => {
    answer(200, { count: 0 });
    const result = await call({ addresses: [A, B] });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/malformed/);
  });

  it("reports a network failure as an error", async () => {
    fetchMock().mockRejectedValueOnce(new Error("socket hang up"));
    const result = await call({ addresses: [A, B] });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/socket hang up/);
  });
});

describe("shapeCompare", () => {
  it("falls back to its own note when the API sends none, and keeps unknown fields", () => {
    const out = shapeCompare({ results: [], extra: 1 });
    expect(out.note).toMatch(/not a payment recommendation/);
    expect(out.count).toBe(0);
    expect(out.extra).toBe(1);
  });

  it("maps slot statuses", () => {
    expect([200, 404, 503, 500, 418, undefined].map(slotStatus)).toEqual(["ready", "unknown", "not ready", "failed", "failed", "failed"]);
  });
});
