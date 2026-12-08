import { McpLocalError, WitnessRequestAbortedError } from "./errors.js";

export interface PollTiming {
  readonly now: () => number;
  readonly sleep: (milliseconds: number, signal: AbortSignal) => Promise<void>;
}

export interface PollOptions<T> {
  readonly probe: (signal: AbortSignal) => Promise<T>;
  readonly isTerminal: (value: T) => boolean;
  readonly maxWaitSeconds: number;
  readonly signal?: AbortSignal;
  readonly onProgress?: (elapsedSeconds: number, totalSeconds: number) => void;
  readonly timing?: PollTiming;
}

export interface PollOutcome<T> {
  readonly value: T;
  readonly waitedSeconds: number;
}

const MAX_GAP_MS = 10_000;
const MIN_REMAINING_BUDGET_MS = 1;

function systemSleep(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new WitnessRequestAbortedError());
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, milliseconds);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new WitnessRequestAbortedError());
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

const systemPollTiming: PollTiming = Object.freeze({
  now: () => Date.now(),
  sleep: systemSleep,
});

function gapMilliseconds(index: number): number {
  if (index === 0) {
    return 1_000;
  }
  if (index === 1) {
    return 2_000;
  }
  if (index === 2) {
    return 5_000;
  }
  return MAX_GAP_MS;
}

interface ProbeController {
  readonly signal: AbortSignal;
  readonly deadlineFired: () => boolean;
  readonly stop: () => void;
}

function linkProbeSignal(
  externalSignal: AbortSignal | undefined,
  remainingMs: number | null,
  timing: PollTiming,
): ProbeController {
  const controller = new AbortController();
  const state = { deadlineFired: false };
  const forwardAbort = (): void => {
    controller.abort();
  };
  if (externalSignal !== undefined) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener("abort", forwardAbort, { once: true });
    }
  }

  const timerController = new AbortController();
  let timerSettled = remainingMs === null;
  if (remainingMs !== null) {
    const budget = Math.max(remainingMs, 0);
    timing.sleep(budget, timerController.signal).then(
      () => {
        timerSettled = true;
        state.deadlineFired = true;
        controller.abort();
      },
      () => {
        timerSettled = true;
      },
    );
  }

  return {
    signal: controller.signal,
    deadlineFired: () => state.deadlineFired,
    stop: () => {
      if (!timerSettled) {
        timerController.abort();
      }
      externalSignal?.removeEventListener("abort", forwardAbort);
    },
  };
}

/**
 * Sonde une ressource jusqu'à un statut terminal ou l'échéance, sans jamais
 * dépasser le budget : chaque requête est interrompue au plus tard à
 * l'échéance et aucune attente ne dort au-delà. Si l'échéance survient avant
 * la première réponse exploitable, l'échec est PLATFORM_TIMEOUT : inventer
 * un statut serait une donnée fabriquée.
 */
export async function pollForTerminal<T>(
  options: PollOptions<T>,
): Promise<PollOutcome<T>> {
  const timing = options.timing ?? systemPollTiming;
  const startMs = timing.now();
  const bounded = options.maxWaitSeconds > 0;
  const deadlineMs = startMs + options.maxWaitSeconds * 1_000;

  if (isAborted(options.signal)) {
    throw new WitnessRequestAbortedError();
  }

  let lastValue: T | undefined;
  let gapIndex = 0;

  const finish = (): PollOutcome<T> => {
    if (lastValue === undefined) {
      throw new McpLocalError("PLATFORM_TIMEOUT");
    }
    return {
      value: lastValue,
      waitedSeconds: Math.round((timing.now() - startMs) / 1_000),
    };
  };

  for (;;) {
    const remainingMs = bounded ? deadlineMs - timing.now() : null;
    if (
      bounded &&
      lastValue !== undefined &&
      remainingMs !== null &&
      remainingMs < MIN_REMAINING_BUDGET_MS
    ) {
      return finish();
    }

    const probeControl = linkProbeSignal(
      options.signal,
      bounded ? remainingMs : null,
      timing,
    );
    let value: T;
    try {
      value = await options.probe(probeControl.signal);
    } catch (error) {
      probeControl.stop();
      if (isAborted(options.signal)) {
        throw new WitnessRequestAbortedError();
      }
      if (probeControl.deadlineFired()) {
        return finish();
      }
      throw error;
    }
    probeControl.stop();
    lastValue = value;

    if (options.isTerminal(value) || !bounded) {
      return finish();
    }

    const remaining = deadlineMs - timing.now();
    if (remaining < MIN_REMAINING_BUDGET_MS) {
      return finish();
    }

    options.onProgress?.(
      Math.round((timing.now() - startMs) / 1_000),
      options.maxWaitSeconds,
    );

    const gap = Math.min(gapMilliseconds(gapIndex), remaining);
    gapIndex += 1;
    try {
      await timing.sleep(gap, options.signal ?? new AbortController().signal);
    } catch {
      throw new WitnessRequestAbortedError();
    }
  }
}
