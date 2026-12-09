import { runStartup } from "./startup.js";

const outcome = runStartup(process.env, (text) => {
  process.stderr.write(text);
});

if (outcome.kind === "failed") {
  process.exitCode = outcome.exitCode;
} else {
  // Clean shutdown follows: closing the transport cancels in-flight
  // requests, the polling timers are settled and the process exits
  // naturally with code 0 once nothing is left alive.
  const shutdown = (): void => {
    void outcome.close();
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}
