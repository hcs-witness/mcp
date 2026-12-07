import { McpServer } from "@modelcontextprotocol/server";

export const MCP_SERVER_NAME = "@hcs-witness/mcp";
export const MCP_SERVER_VERSION = "0.0.0";

export function createWitnessMcpServer(): McpServer {
  return new McpServer(
    { name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION },
    { capabilities: { tools: {} } },
  );
}
