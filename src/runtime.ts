import type { WitnessConfig } from "./config.js";
import { createWitnessMcpServer } from "./mcp.js";
import { createWitnessClient, type WitnessClient } from "./witness-client.js";
import type { McpServer } from "@modelcontextprotocol/server";

export interface WitnessRuntime {
  readonly server: McpServer;
  readonly witnessClient: WitnessClient;
}

export function createWitnessRuntime(config: WitnessConfig): WitnessRuntime {
  const witnessClient = createWitnessClient(config);
  return {
    server: createWitnessMcpServer({
      witnessClient,
      allowedSubjects: config.allowedSubjects,
    }),
    witnessClient,
  };
}
