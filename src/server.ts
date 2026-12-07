import { missingRequiredEnvironmentVariables } from "./environment.js";
import { createWitnessMcpServer } from "./server-factory.js";

function main(environment: NodeJS.ProcessEnv): void {
  const missing = missingRequiredEnvironmentVariables(environment);
  if (missing.length > 0) {
    process.stderr.write(
      `hcs-witness-mcp: missing required environment variables: ${missing.join(", ")}\n`,
    );
    process.exitCode = 1;
    return;
  }

  createWitnessMcpServer();
  process.stderr.write(
    "hcs-witness-mcp: development skeleton; approval tools are not implemented yet\n",
  );
  process.exitCode = 1;
}

main(process.env);
