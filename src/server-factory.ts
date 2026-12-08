import { McpServer } from "@modelcontextprotocol/server";

import { PACKAGE_VERSION } from "./version.js";

export const MCP_SERVER_NAME = "@hcs-witness/mcp";
export const MCP_SERVER_VERSION = PACKAGE_VERSION;

export function createWitnessMcpServer(): McpServer {
  return new McpServer(
    { name: MCP_SERVER_NAME, version: PACKAGE_VERSION },
    { capabilities: { tools: {} } },
  );
}
