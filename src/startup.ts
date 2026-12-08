import { loadConfig } from "./config.js";
import { ConfigError } from "./errors.js";
import { createWitnessRuntime } from "./runtime.js";

export type StderrWriter = (text: string) => void;

export function runStartup(
  environment: NodeJS.ProcessEnv,
  writeStderr: StderrWriter,
): number {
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
    return 1;
  }

  createWitnessRuntime(config);
  writeStderr(
    "hcs-witness-mcp: development skeleton; approval tools are not implemented yet\n",
  );
  return 1;
}
