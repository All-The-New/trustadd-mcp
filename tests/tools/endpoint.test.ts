import { z } from "zod";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { registerEndpointTools } from "../../src/tools/endpoint.js";

function fakeServer() {
  const tools = new Map<string, { config: any; handler: Function }>();
  return {
    registerTool(name: string, config: any, handler: Function) {
      tools.set(name, { config, handler });
    },
    tools,
  };
}

const URL_IN = "https://api.example.com/v1/search?q=a%20b&lang=en";
const ANSWER = {
  url: "https://api.example.com/v1/search?q=a%20b",
  verdict: "caution",
  score: 62,
  reasons: ["Pay-to address is unverified."],
  scope: "payment-request",
  options: [],
  match: null,
  agents: [],
  lastProbedAt: "2026-12-11T00:00:00.000Z",
  lastValidChallengeAt: "2026-12-11T00:00:00.000Z",
  rulesVersion: 2,
};

describe("check_endpoint tool", () => {
  let server: ReturnType<typeof fakeServer>;
  let spy: any;

  beforeEach(() => {
    server = fakeServer();
    registerEndpointTools(server as any);
    spy = vi.fn();
    vi.stubGlobal("fetch", spy);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.TRUSTADD_API_KEY;
    delete process.env.TRUSTADD_API_VERSION_OVERRIDE;
  });

  const tool = () => server.tools.get("check_endpoint")!;
  const calledUrl = () => new URL(spy.mock.calls[0][0] as string);

  it("registers check_endpoint", () => {
    expect(server.tools.has("check_endpoint")).toBe(true);
  });

  it("says the check covers the payment request, not delivery", () => {
    const d: string = tool().config.description;
    expect(d).toMatch(/payment request/i);
    expect(d).toMatch(/not (whether )?(the )?(delivery|deliver)/i);
  });

  it("calls /api/v1/endpoint-check with the URL encoded", async () => {
    spy.mockResolvedValueOnce({ status: 200, json: async () => ANSWER });
    const result = await tool().handler({ url: URL_IN });
    expect(calledUrl().pathname).toBe("/api/v1/endpoint-check");
    expect(calledUrl().searchParams.get("url")).toBe(URL_IN);
    expect(calledUrl().searchParams.has("network")).toBe(false);
    const body = JSON.parse(result.content[0].text);
    expect(body.verdict).toBe("caution");
    expect(body.score).toBe(62);
    expect(body.reasons).toEqual(ANSWER.reasons);
    expect(result.isError).toBeUndefined();
  });

  it("passes the picked option through", async () => {
    spy.mockResolvedValueOnce({ status: 200, json: async () => ({ ...ANSWER, verdict: "pay" }) });
    await tool().handler({
      url: URL_IN, protocol: "x402", network: "eip155:8453", asset: "0xabc", payTo: "0xdef", amount: "10000",
    });
    const p = calledUrl().searchParams;
    expect(p.get("protocol")).toBe("x402");
    expect(p.get("network")).toBe("eip155:8453");
    expect(p.get("asset")).toBe("0xabc");
    expect(p.get("payTo")).toBe("0xdef");
    expect(p.get("amount")).toBe("10000");
  });

  it("returns an unknown URL as a normal answer, not an error", async () => {
    spy.mockResolvedValueOnce({ status: 200, json: async () => ({ ...ANSWER, verdict: "unknown", score: null }) });
    const result = await tool().handler({ url: URL_IN });
    expect(result.isError).toBeUndefined();
    expect(JSON.parse(result.content[0].text).verdict).toBe("unknown");
  });

  it("shows the API's own message on a 400", async () => {
    spy.mockResolvedValueOnce({
      status: 400,
      json: async () => ({ error: "Invalid payment option", message: "Missing: asset." }),
    });
    const result = await tool().handler({ url: URL_IN, network: "base" });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Missing: asset.");
    expect(result.content[0].text).not.toMatch(/address/i);
  });

  it("explains a 429 for anonymous callers", async () => {
    spy.mockResolvedValueOnce({ status: 429, json: async () => ({}) });
    const result = await tool().handler({ url: URL_IN });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/rate limit/i);
  });

  it("accepts and rejects amounts exactly as the API does", () => {
    const amount = z.object(tool().config.inputSchema).shape.amount;
    expect(amount.safeParse("1".repeat(60)).success).toBe(true);
    expect(amount.safeParse(" 10000 ").success).toBe(true);
    expect(amount.safeParse("0010").success).toBe(true);
    expect(amount.safeParse("1".repeat(60) + "1").success).toBe(false);
    expect(amount.safeParse("1".repeat(61)).success).toBe(false);
    expect(amount.safeParse("1.0").success).toBe(false);
    expect(amount.safeParse("+5").success).toBe(false);
    expect(amount.safeParse("").success).toBe(false);
  });

  it("reports a 503 and a 500 as tool errors", async () => {
    spy.mockResolvedValueOnce({ status: 503, json: async () => null });
    const down = await tool().handler({ url: URL_IN });
    expect(down.isError).toBe(true);
    expect(down.content[0].text).toMatch(/unavailable/i);
    spy.mockResolvedValueOnce({ status: 500, json: async () => null });
    const broken = await tool().handler({ url: URL_IN });
    expect(broken.isError).toBe(true);
    expect(broken.content[0].text).toContain("500");
  });

  it("reports a network failure as a tool error", async () => {
    spy.mockRejectedValueOnce(new Error("boom"));
    const result = await tool().handler({ url: URL_IN });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("boom");
  });

  it("stays on /api/v1 even when the version override is set", async () => {
    process.env.TRUSTADD_API_VERSION_OVERRIDE = "v2";
    spy.mockResolvedValueOnce({ status: 200, json: async () => ANSWER });
    await tool().handler({ url: URL_IN });
    expect(calledUrl().pathname).toBe("/api/v1/endpoint-check");
  });

  it("sends the API key when set", async () => {
    process.env.TRUSTADD_API_KEY = "tk_test";
    spy.mockResolvedValueOnce({ status: 200, json: async () => ANSWER });
    await tool().handler({ url: URL_IN });
    expect(spy.mock.calls[0][1].headers.Authorization).toBe("Bearer tk_test");
  });
});
