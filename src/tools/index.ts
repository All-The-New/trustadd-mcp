import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerTrustTools } from "./trust.js";
import { registerMppTools } from "./mpp.js";
import { registerAnalyticsTools } from "./analytics.js";
import { registerStatusTools } from "./status.js";
import { registerEndpointTools } from "./endpoint.js";
import { registerCompareTools } from "./compare.js";

export function registerAllTools(server: McpServer): void {
  registerTrustTools(server);
  registerCompareTools(server);
  registerMppTools(server);
  registerAnalyticsTools(server);
  registerStatusTools(server);
  registerEndpointTools(server);
}
