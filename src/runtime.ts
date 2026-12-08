import type { WitnessConfig } from "./config.js";
import { createWitnessMcpServer } from "./server-factory.js";
import { createWitnessClient, type WitnessClient } from "./witness-client.js";
import type { McpServer } from "@modelcontextprotocol/server";

export interface WitnessRuntime {
  readonly server: McpServer;
  readonly witnessClient: WitnessClient;
}

export function createWitnessRuntime(config: WitnessConfig): WitnessRuntime {
  return {
    server: createWitnessMcpServer(),
    witnessClient: createWitnessClient(config),
  };
}
