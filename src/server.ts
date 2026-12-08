import { runStartup } from "./startup.js";

const outcome = runStartup(process.env, (text) => {
  process.stderr.write(text);
});

if (outcome.kind === "failed") {
  process.exitCode = outcome.exitCode;
} else {
  // L'arrêt propre suit : la fermeture du transport annule les requêtes
  // en cours, les minuteurs du sondage sont soldés et le processus sort
  // naturellement avec le code 0 quand il ne reste plus rien de vivant.
  const shutdown = (): void => {
    void outcome.close();
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}
