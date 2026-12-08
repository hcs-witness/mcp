import type { PollTiming } from "../src/polling.js";

interface Sleeper {
  readonly wakeAt: number;
  readonly resolve: () => void;
  readonly reject: (error: Error) => void;
  cleanup: () => void;
}

/**
 * Horloge pilotée pour les tests d'attente : le temps n'avance que par
 * advance(), les sommeils ne coûtent aucune attente réelle et les dormeurs
 * restants sont comptables pour prouver l'absence de minuteur survivant.
 */
export class FakeClock {
  private currentTime = 0;
  private sleepers: Sleeper[] = [];

  readonly timing: PollTiming = {
    now: () => this.currentTime,
    sleep: (milliseconds, signal) =>
      new Promise<void>((resolve, reject) => {
        if (signal.aborted) {
          reject(new Error("aborted"));
          return;
        }
        const sleeper: Sleeper = {
          wakeAt: this.currentTime + milliseconds,
          resolve: () => {
            this.removeSleeper(sleeper);
            resolve();
          },
          reject: (error) => {
            this.removeSleeper(sleeper);
            reject(error);
          },
          cleanup: () => undefined,
        };
        const onAbort = (): void => {
          signal.removeEventListener("abort", onAbort);
          sleeper.reject(new Error("aborted"));
        };
        signal.addEventListener("abort", onAbort);
        sleeper.cleanup = () => {
          signal.removeEventListener("abort", onAbort);
        };
        this.sleepers.push(sleeper);
      }),
  };

  now(): number {
    return this.currentTime;
  }

  advance(milliseconds: number): void {
    this.currentTime += milliseconds;
    const due = this.sleepers
      .filter((sleeper) => sleeper.wakeAt <= this.currentTime)
      .sort((left, right) => left.wakeAt - right.wakeAt);
    for (const sleeper of due) {
      sleeper.cleanup();
      sleeper.resolve();
    }
  }

  get pendingSleepers(): number {
    return this.sleepers.length;
  }

  private removeSleeper(sleeper: Sleeper): void {
    const index = this.sleepers.indexOf(sleeper);
    if (index >= 0) {
      this.sleepers.splice(index, 1);
    }
  }
}

/** Vide la file des microtâches et quelques tours de boucle d'événements
 * réels pour laisser les sondes HTTP locales aboutir. */
export async function flushEventLoop(turns = 8): Promise<void> {
  for (let index = 0; index < turns; index += 1) {
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
  }
}

/** Pilote l'horloge par petits pas jusqu'à l'issue de la promesse, en
 * laissant les microtâches et les sondes HTTP locales aboutir entre deux
 * pas. */
export async function driveUntilSettled(
  clock: FakeClock,
  outcome: Promise<unknown>,
  maxIterations = 400,
): Promise<void> {
  let settled = false;
  const isSettled = (): boolean => settled;
  void outcome.then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    },
  );
  let iterations = 0;
  while (!isSettled() && iterations < maxIterations) {
    clock.advance(250);
    iterations += 1;
    await flushEventLoop(6);
  }
}
