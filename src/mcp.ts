import { McpServer } from "@modelcontextprotocol/server";

import { registerRequestHumanApprovalTool } from "./tools/request-human-approval.js";
import { PACKAGE_VERSION } from "./version.js";
import type { WitnessClient } from "./witness-client.js";

export const MCP_SERVER_NAME = "@hcs-witness/mcp";
export const MCP_SERVER_VERSION = PACKAGE_VERSION;

export interface WitnessMcpServerDeps {
  readonly witnessClient: WitnessClient;
  readonly allowedSubjects: readonly string[];
}

export function createWitnessMcpServer(deps: WitnessMcpServerDeps): McpServer {
  const server = new McpServer(
    { name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION },
    { capabilities: { tools: {} } },
  );
  registerRequestHumanApprovalTool(server, deps);
  return server;
}
