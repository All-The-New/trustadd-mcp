// #762: the trust tools return the Trust Stamp link of the exact Agent the API resolved, and the
// answer as structured data (structuredContent + outputSchema) beside today's JSON text. Run
// through a real McpServer and Client, so the SDK's own output validation applies.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { registerTrustTools } from "../../src/tools/trust.js";

const ADDRESS = "0x538aa4800ae2bd8e90556899514376ab96113a8e";
const STAMP = {
  agentId: "5746a2f8-48d9-492f-b037-c2f7ec1e270e",
  imageUrl: "https://trustadd.com/cards/stamp/5746a2f8-48d9-492f-b037-c2f7ec1e270e.svg",
  pngUrl: "https://trustadd.com/cards/stamp/5746a2f8-48d9-492f-b037-c2f7ec1e270e.png",
  pageUrl: "https://trustadd.com/agent/5746a2f8-48d9-492f-b037-c2f7ec1e270e",
};

const ANSWERS: Record<string, unknown> = {
  lookup_agent: { found: true, name: "Silverback", verdict: "TRUSTED", stamp: STAMP },
  check_agent_trust: { address: "0x8004a169fb4a3325136eb29fa0ceb6d2e539a432", chainId: 8453, name: "Silverback", verdict: "TRUSTED", score: 61, flags: [], confidence: { level: "medium" }, stamp: STAMP },
  get_trust_report: { agent: { id: STAMP.agentId, name: "Silverback" }, trustRating: { score: 61, verdict: "TRUSTED" }, meta: { reportVersion: 7 }, stamp: STAMP },
};

let client: Client;

beforeEach(async () => {
  vi.stubGlobal("fetch", vi.fn());
  const server = new McpServer({ name: "test", version: "0.0.0" });
  registerTrustTools(server);
  const [a, b] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "test-client", version: "0.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
});
afterEach(() => { vi.unstubAllGlobals(); });

const answer = (status: number, body: unknown) => (globalThis.fetch as any).mockResolvedValueOnce({ status, json: async () => body });

describe("trust tools and the Trust Stamp (#762)", () => {
  it("each trust tool declares an output schema with the stamp", async () => {
    const { tools } = await client.listTools();
    for (const name of ["lookup_agent", "check_agent_trust", "get_trust_report"]) {
      const tool = tools.find((t) => t.name === name)!;
      expect(tool.outputSchema?.type, name).toBe("object");
      expect(Object.keys((tool.outputSchema as any).properties), name).toContain("stamp");
      expect(tool.description, name).toMatch(/Trust Stamp/);
    }
  });

  it.each(Object.keys(ANSWERS))("%s returns the stamp of the Agent the API resolved, as structured data and JSON text", async (name) => {
    answer(200, ANSWERS[name]);
    const result: any = await client.callTool({ name, arguments: { address: ADDRESS } });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toEqual(ANSWERS[name]);
    expect(result.structuredContent.stamp).toEqual(STAMP);
    expect(JSON.parse(result.content[0].text)).toEqual(ANSWERS[name]);
  });

  it("lookup_agent by wallet address alone still gets the resolved Agent's stamp", async () => {
    answer(200, ANSWERS.lookup_agent);
    const result: any = await client.callTool({ name: "lookup_agent", arguments: { address: ADDRESS } });
    expect((globalThis.fetch as any).mock.calls[0][0]).toContain(`/api/v1/trust/${ADDRESS}/exists`);
    expect(result.structuredContent.stamp.agentId).toBe(STAMP.agentId);
  });

  it("an unknown Agent is a valid structured UNKNOWN with no stamp", async () => {
    answer(404, { verdict: "UNKNOWN" });
    const result: any = await client.callTool({ name: "check_agent_trust", arguments: { address: ADDRESS } });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toEqual({ verdict: "UNKNOWN", message: "No agent found for this address" });
    answer(200, { found: false, name: null, verdict: "UNKNOWN" });
    const lookup: any = await client.callTool({ name: "lookup_agent", arguments: { address: ADDRESS } });
    expect(lookup.structuredContent).toEqual({ found: false, name: null, verdict: "UNKNOWN" });
  });

  it("an older API without stamp, or with new fields, still validates", async () => {
    answer(200, { verdict: "BUILDING", score: 45, somethingNew: { x: 1 }, stale: true });
    const result: any = await client.callTool({ name: "check_agent_trust", arguments: { address: ADDRESS } });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent.somethingNew).toEqual({ x: 1 });
  });

  it("a malformed answer is an error, not a failed validation", async () => {
    answer(200, null);
    const result: any = await client.callTool({ name: "get_trust_report", arguments: { address: ADDRESS } });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/malformed/);
  });

  it("a report still being built passes on the stored verdict and the stamp, as an error to retry", async () => {
    const building = { degraded: true, verdict: "TRUSTED", score: 61, stamp: STAMP, message: "The full report is still being built. Try again in a few seconds." };
    answer(503, building);
    const result: any = await client.callTool({ name: "get_trust_report", arguments: { address: ADDRESS } });
    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content[0].text)).toEqual(building);
    answer(503, null);
    const down: any = await client.callTool({ name: "get_trust_report", arguments: { address: ADDRESS } });
    expect(down.content[0].text).toMatch(/temporarily unavailable/);
  });

  it("errors (rate limit) stay plain errors", async () => {
    answer(429, null);
    const result: any = await client.callTool({ name: "check_agent_trust", arguments: { address: ADDRESS } });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
  });
});
