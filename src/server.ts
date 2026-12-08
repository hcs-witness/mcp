import { runStartup } from "./startup.js";

process.exitCode = runStartup(process.env, (text) => {
  process.stderr.write(text);
});
