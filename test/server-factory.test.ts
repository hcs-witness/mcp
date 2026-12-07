import { McpServer } from "@modelcontextprotocol/server";
import { describe, expect, it } from "vitest";

import {
  createWitnessMcpServer,
  MCP_SERVER_NAME,
  MCP_SERVER_VERSION,
} from "../src/server-factory.js";

describe("createWitnessMcpServer", () => {
  it("creates an MCP server without registering any tool", () => {
    const server = createWitnessMcpServer();

    expect(server).toBeInstanceOf(McpServer);
    expect(
      server.toolInputSchemaJson("request_human_approval"),
    ).toBeUndefined();
    expect(
      server.toolInputSchemaJson("wait_for_approval_decision"),
    ).toBeUndefined();
    expect(MCP_SERVER_NAME).toBe("@hcs-witness/mcp");
    expect(MCP_SERVER_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
