import type { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";

import { loadConfig } from "./config.js";
import { ConfigError } from "./errors.js";
import { createWitnessRuntime } from "./runtime.js";

export type StderrWriter = (text: string) => void;

interface StdioServeHandle {
  close(): Promise<void>;
}

export type StdioServeFunction = (
  factory: () => McpServer,
  options: { onerror: (error: Error) => void },
) => StdioServeHandle;

export type StartupOutcome =
  | { readonly kind: "failed"; readonly exitCode: number }
  | { readonly kind: "running"; readonly close: () => Promise<void> };

export function runStartup(
  environment: NodeJS.ProcessEnv,
  writeStderr: StderrWriter,
  serve: StdioServeFunction = serveStdio,
): StartupOutcome {
  let config;
  try {
    config = loadConfig(environment);
  } catch (error) {
    if (error instanceof ConfigError) {
      writeStderr(`hcs-witness-mcp: ${error.message}\n`);
    } else {
      writeStderr(
        "hcs-witness-mcp: CONFIG_INVALID configuration could not be loaded\n",
      );
    }
    return { kind: "failed", exitCode: 1 };
  }

  const runtime = createWitnessRuntime(config);
  const handle = serve(() => runtime.server, {
    onerror: (error) => {
      writeStderr(`hcs-witness-mcp: ${error.message}\n`);
    },
  });
  return {
    kind: "running",
    close: () => handle.close(),
  };
}
