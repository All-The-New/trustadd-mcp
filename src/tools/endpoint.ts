import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { apiGet, formatError } from "../lib/api.js";
import { readApiKey } from "../lib/auth.js";
import { errorResult, textResult } from "../lib/responses.js";
import { apiPath } from "../lib/versioning.js";

const FIELD_MAX = 200;
const URL_MAX = 2000;

export function registerEndpointTools(server: McpServer): void {
  server.registerTool(
    "check_endpoint",
    {
      description:
        "Check an x402 or MPP payment endpoint just before paying it. Takes the endpoint URL and, optionally, the payment option " +
        "you picked from its payment request (protocol, network, asset, payTo, amount). Returns a verdict (pay / caution / avoid / unknown), " +
        "an Endpoint score (0-100), the reasons behind it, the saved payment options, whether your picked option matches what TrustAdd saw " +
        "(this catches a swapped pay-to address), the Agents that list the URL, and when TrustAdd last probed it. " +
        "Send the full picked option (protocol, network, asset, payTo, amount) to be able to get `pay`; a URL alone answers at most `caution`. " +
        "Sending payTo or amount requires both network and asset. An unknown URL returns verdict `unknown`, not an error. " +
        "IMPORTANT: TrustAdd checks the payment request (who gets paid, on which network, how much, how reliably the request is offered), " +
        "not delivery of the paid result. `pay` does not promise the service works. TrustAdd answers from saved probe results and does not call the URL when you ask. " +
        "Free; subject to anonymous rate limits — set TRUSTADD_API_KEY for higher quotas.",
      inputSchema: {
        url: z.string().min(1).max(URL_MAX).describe("The endpoint URL you are about to pay (http or https)"),
        protocol: z.enum(["x402", "mpp"]).optional().describe("Payment protocol of the option you picked. Default: every protocol seen for the URL"),
        network: z.string().min(1).max(FIELD_MAX).optional().describe("Network of the option you picked, e.g. 'eip155:8453' or 'base'"),
        asset: z.string().min(1).max(FIELD_MAX).optional().describe("Asset (token address) of the option you picked. Required with network"),
        payTo: z.string().min(1).max(FIELD_MAX).optional().describe("Pay-to address from the payment request you were just sent"),
        amount: z
          .string()
          // Same rule as the API (parseAtomicAmount): 1-60 digits after trimming. Written as a pattern so the published schema agrees.
          .regex(/^\s*\d{1,60}\s*$/, "amount must be 1 to 60 digits (atomic units)")
          .optional()
          .describe("Amount from the payment request, in atomic units (digits only)"),
      },
    },
    async ({ url, protocol, network, asset, payTo, amount }) => {
      try {
        const params = new URLSearchParams({ url });
        const optional = { protocol, network, asset, payTo, amount };
        for (const [k, v] of Object.entries(optional)) if (v !== undefined) params.set(k, v.trim());
        const { status, data } = await apiGet(`${apiPath("endpoint", "/endpoint-check")}?${params.toString()}`);
        if (status === 400) {
          const message = (data as { message?: string } | null)?.message;
          return errorResult(message ? `Invalid request: ${message}` : "Invalid request");
        }
        if (status === 429) {
          return errorResult(
            readApiKey()
              ? "Rate limit exceeded for your API key — retry after the window resets"
              : "Anonymous rate limit exceeded — register a free API key at https://trustadd.com/register for higher limits"
          );
        }
        if (status === 503) return errorResult("TrustAdd API is temporarily unavailable");
        if (status >= 400) return errorResult(`TrustAdd API error (HTTP ${status})`);
        return textResult(data);
      } catch (err) {
        return errorResult(formatError(err));
      }
    }
  );
}
