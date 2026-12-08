import { describe, expect, it, vi } from "vitest";

import { WitnessRequestAbortedError } from "../src/errors.js";
import { pollForTerminal } from "../src/polling.js";
import { FakeClock, driveUntilSettled, flushEventLoop } from "./fake-clock.js";

interface ProbeCall {
  readonly signal: AbortSignal;
}

function isTerminalStatus(value: { status: string }): boolean {
  return ["approved", "denied", "failed", "expired"].includes(value.status);
}

function pendingValue() {
  return { status: "pending" };
}

describe("pollForTerminal immediate outcomes", () => {
  it("returns at once when the first probe is terminal", async () => {
    const clock = new FakeClock();
    const probes: ProbeCall[] = [];
    const outcome = await pollForTerminal({
      probe: (signal) => {
        probes.push({ signal });
        return Promise.resolve({ status: "approved" });
      },
      isTerminal: isTerminalStatus,
      maxWaitSeconds: 30,
      timing: clock.timing,
    });

    expect(outcome.value).toEqual({ status: "approved" });
    expect(outcome.waitedSeconds).toBe(0);
    expect(probes).toHaveLength(1);
    expect(clock.pendingSleepers).toBe(0);
  });

  it("performs a single read when max_wait_seconds is 0", async () => {
    const clock = new FakeClock();
    let probeCount = 0;
    const outcome = await pollForTerminal({
      probe: () => {
        probeCount += 1;
        return Promise.resolve(pendingValue());
      },
      isTerminal: isTerminalStatus,
      maxWaitSeconds: 0,
      timing: clock.timing,
    });

    expect(outcome.value).toEqual(pendingValue());
    expect(outcome.waitedSeconds).toBe(0);
    expect(probeCount).toBe(1);
    expect(clock.pendingSleepers).toBe(0);
  });

  it("rejects cancellation requested before the first probe", async () => {
    const clock = new FakeClock();
    const controller = new AbortController();
    controller.abort();
    let probeCount = 0;

    await expect(
      pollForTerminal({
        probe: () => {
          probeCount += 1;
          return Promise.resolve(pendingValue());
        },
        isTerminal: isTerminalStatus,
        maxWaitSeconds: 30,
        signal: controller.signal,
        timing: clock.timing,
      }),
    ).rejects.toBeInstanceOf(WitnessRequestAbortedError);
    expect(probeCount).toBe(0);
  });
});

describe("pollForTerminal wait sequence", () => {
  it("follows the 1, 2, 5, 10 seconds backoff up to the deadline", async () => {
    const clock = new FakeClock();
    const probeTimes: number[] = [];
    const outcome = pollForTerminal({
      probe: () => {
        probeTimes.push(clock.now());
        return Promise.resolve(pendingValue());
      },
      isTerminal: isTerminalStatus,
      maxWaitSeconds: 30,
      timing: clock.timing,
    });
    await flushEventLoop(4);
    await driveUntilSettled(clock, outcome);
    const result = await outcome;

    expect(result.value).toEqual(pendingValue());
    expect(result.waitedSeconds).toBe(30);
    expect(probeTimes).toEqual([0, 1_000, 3_000, 8_000, 18_000, 28_000]);
    expect(clock.pendingSleepers).toBe(0);
  });

  it("caps the backoff at 10 seconds over a longer wait", async () => {
    const clock = new FakeClock();
    const probeTimes: number[] = [];
    const outcome = pollForTerminal({
      probe: () => {
        probeTimes.push(clock.now());
        return Promise.resolve(pendingValue());
      },
      isTerminal: isTerminalStatus,
      maxWaitSeconds: 60,
      timing: clock.timing,
    });
    await flushEventLoop(4);
    await driveUntilSettled(clock, outcome);
    const result = await outcome;

    expect(probeTimes).toEqual([
      0, 1_000, 3_000, 8_000, 18_000, 28_000, 38_000, 48_000, 58_000,
    ]);
    expect(result.waitedSeconds).toBe(60);
    expect(clock.pendingSleepers).toBe(0);
  });

  it("stops probing as soon as a terminal status appears", async () => {
    const clock = new FakeClock();
    const probeTimes: number[] = [];
    let call = 0;
    const outcome = pollForTerminal({
      probe: () => {
        probeTimes.push(clock.now());
        call += 1;
        return Promise.resolve(
          call < 3 ? pendingValue() : { status: "approved" },
        );
      },
      isTerminal: isTerminalStatus,
      maxWaitSeconds: 60,
      timing: clock.timing,
    });
    await flushEventLoop(4);
    await driveUntilSettled(clock, outcome);
    const result = await outcome;

    expect(result.value).toEqual({ status: "approved" });
    expect(probeTimes).toEqual([0, 1_000, 3_000]);
    expect(result.waitedSeconds).toBe(3);
    expect(clock.pendingSleepers).toBe(0);
  });

  it("never sleeps beyond the deadline", async () => {
    const clock = new FakeClock();
    const probeTimes: number[] = [];
    const outcome = pollForTerminal({
      probe: () => {
        probeTimes.push(clock.now());
        return Promise.resolve(pendingValue());
      },
      isTerminal: isTerminalStatus,
      maxWaitSeconds: 7,
      timing: clock.timing,
    });
    await flushEventLoop(4);
    await driveUntilSettled(clock, outcome);
    const result = await outcome;

    // t0, t1, t3 puis l'attente de 5 s est rognée à 4 s : échéance à t7.
    expect(probeTimes).toEqual([0, 1_000, 3_000]);
    expect(result.waitedSeconds).toBe(7);
    expect(clock.now()).toBeLessThanOrEqual(8_000);
  });
});

describe("pollForTerminal slow platform", () => {
  it("expires with the last known status when a probe outlives the deadline", async () => {
    const clock = new FakeClock();
    let call = 0;
    let settleTime = 0;
    const outcome = pollForTerminal({
      probe: (signal) => {
        call += 1;
        if (call === 1) {
          return Promise.resolve(pendingValue());
        }
        return new Promise((_resolve, reject) => {
          signal.addEventListener(
            "abort",
            () => {
              reject(new Error("aborted probe"));
            },
            { once: true },
          );
        });
      },
      isTerminal: isTerminalStatus,
      maxWaitSeconds: 5,
      timing: clock.timing,
    });
    void outcome.then(() => {
      settleTime = clock.now();
    });
    await flushEventLoop(4);
    await driveUntilSettled(clock, outcome);
    const result = await outcome;

    expect(result.value).toEqual(pendingValue());
    expect(result.waitedSeconds).toBe(5);
    expect(settleTime).toBeLessThanOrEqual(6_000);
    expect(clock.pendingSleepers).toBe(0);
  });

  it("fails with PLATFORM_TIMEOUT when the deadline precedes any response", async () => {
    const clock = new FakeClock();
    let settleTime = 0;
    const outcome = pollForTerminal({
      probe: (signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener(
            "abort",
            () => {
              reject(new Error("aborted probe"));
            },
            { once: true },
          );
        }),
      isTerminal: isTerminalStatus,
      maxWaitSeconds: 4,
      timing: clock.timing,
    });
    void outcome.catch(() => {
      settleTime = clock.now();
    });
    await flushEventLoop(4);
    await driveUntilSettled(clock, outcome);

    await expect(outcome).rejects.toMatchObject({
      code: "PLATFORM_TIMEOUT",
    });
    expect(settleTime).toBeLessThanOrEqual(5_000);
    expect(clock.pendingSleepers).toBe(0);
  });

  it("bounds each request by the remaining time when it is smaller than 10 seconds", async () => {
    const clock = new FakeClock();
    const abortTimes: number[] = [];
    const outcome = pollForTerminal({
      probe: (signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener(
            "abort",
            () => {
              abortTimes.push(clock.now());
              reject(new Error("aborted probe"));
            },
            { once: true },
          );
        }),
      isTerminal: isTerminalStatus,
      maxWaitSeconds: 4,
      timing: clock.timing,
    });
    await flushEventLoop(4);
    await driveUntilSettled(clock, outcome);
    await expect(outcome).rejects.toMatchObject({ code: "PLATFORM_TIMEOUT" });

    expect(abortTimes).toEqual([4_000]);
  });
});

describe("pollForTerminal cancellation", () => {
  it("stops immediately during a sleep and leaves no sleeper or probe", async () => {
    const clock = new FakeClock();
    const controller = new AbortController();
    let probeCount = 0;
    const outcome = pollForTerminal({
      probe: () => {
        probeCount += 1;
        return Promise.resolve(pendingValue());
      },
      isTerminal: isTerminalStatus,
      maxWaitSeconds: 30,
      signal: controller.signal,
      timing: clock.timing,
    });
    await flushEventLoop(4);

    expect(probeCount).toBe(1);
    expect(clock.pendingSleepers).toBe(1);
    controller.abort();

    await expect(outcome).rejects.toBeInstanceOf(WitnessRequestAbortedError);
    await flushEventLoop(4);
    expect(clock.pendingSleepers).toBe(0);
    expect(probeCount).toBe(1);
  });

  it("stops immediately during a probe and leaves no survivor", async () => {
    const clock = new FakeClock();
    const controller = new AbortController();
    let probeCount = 0;
    const outcome = pollForTerminal({
      probe: (signal) => {
        probeCount += 1;
        return new Promise((_resolve, reject) => {
          signal.addEventListener(
            "abort",
            () => {
              reject(new Error("aborted probe"));
            },
            { once: true },
          );
        });
      },
      isTerminal: isTerminalStatus,
      maxWaitSeconds: 30,
      signal: controller.signal,
      timing: clock.timing,
    });
    await flushEventLoop(4);

    expect(probeCount).toBe(1);
    controller.abort();

    await expect(outcome).rejects.toBeInstanceOf(WitnessRequestAbortedError);
    await flushEventLoop(4);
    expect(clock.pendingSleepers).toBe(0);
    expect(probeCount).toBe(1);
  });
});

describe("pollForTerminal progress", () => {
  it("reports elapsed over total after each non-terminal probe", async () => {
    const clock = new FakeClock();
    const progress: [number, number][] = [];
    const outcome = pollForTerminal({
      probe: () => Promise.resolve(pendingValue()),
      isTerminal: isTerminalStatus,
      maxWaitSeconds: 7,
      onProgress: (elapsed, total) => {
        progress.push([elapsed, total]);
      },
      timing: clock.timing,
    });
    await flushEventLoop(4);
    await driveUntilSettled(clock, outcome);
    await outcome;

    expect(progress.length).toBeGreaterThan(0);
    for (const [elapsed, total] of progress) {
      expect(total).toBe(7);
      expect(elapsed).toBeGreaterThanOrEqual(0);
      expect(elapsed).toBeLessThanOrEqual(7);
    }
    expect(progress[0]).toEqual([0, 7]);
  });

  it("propagates probe errors without retrying", async () => {
    const clock = new FakeClock();
    let probeCount = 0;
    await expect(
      pollForTerminal({
        probe: () => {
          probeCount += 1;
          return Promise.reject(new Error("network down"));
        },
        isTerminal: isTerminalStatus,
        maxWaitSeconds: 30,
        timing: clock.timing,
      }),
    ).rejects.toThrow("network down");
    expect(probeCount).toBe(1);
    expect(clock.pendingSleepers).toBe(0);
  });
});

describe("pollForTerminal system timing", () => {
  it("uses the production clock and sleep when no timing is injected", async () => {
    vi.useFakeTimers();
    try {
      let probeCount = 0;
      const outcome = pollForTerminal({
        probe: () => {
          probeCount += 1;
          return Promise.resolve(pendingValue());
        },
        isTerminal: isTerminalStatus,
        maxWaitSeconds: 2,
      });

      await vi.advanceTimersByTimeAsync(3_000);
      const result = await outcome;

      expect(result.value).toEqual(pendingValue());
      expect(result.waitedSeconds).toBe(2);
      expect(probeCount).toBe(2);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects a system sleep entered with an already aborted signal", async () => {
    vi.useFakeTimers();
    try {
      const controller = new AbortController();
      const outcome = pollForTerminal({
        probe: () => {
          controller.abort();
          return Promise.resolve(pendingValue());
        },
        isTerminal: isTerminalStatus,
        maxWaitSeconds: 30,
        signal: controller.signal,
      });

      await expect(outcome).rejects.toBeInstanceOf(WitnessRequestAbortedError);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("cancels a system sleep in progress without a surviving timer", async () => {
    vi.useFakeTimers();
    try {
      const controller = new AbortController();
      let probeCount = 0;
      const outcome = pollForTerminal({
        probe: () => {
          probeCount += 1;
          return Promise.resolve(pendingValue());
        },
        isTerminal: isTerminalStatus,
        maxWaitSeconds: 30,
        signal: controller.signal,
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(probeCount).toBe(1);

      controller.abort();
      await expect(outcome).rejects.toBeInstanceOf(WitnessRequestAbortedError);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("pollForTerminal edge timing", () => {
  it("links a probe even when cancellation lands between two iterations", async () => {
    const clock = new FakeClock();
    const controller = new AbortController();
    const outcome = pollForTerminal({
      probe: () => Promise.resolve(pendingValue()),
      isTerminal: isTerminalStatus,
      maxWaitSeconds: 30,
      signal: controller.signal,
      timing: clock.timing,
    });
    await flushEventLoop(4);
    // L'annulation tombe après la fin du premier sommeil mais avant que la
    // boucle ne reprenne : la sonde suivante est liée à un signal déjà
    // annulé, puis le sommeil suivant rejette immédiatement.
    clock.advance(1_000);
    controller.abort();
    await expect(outcome).rejects.toBeInstanceOf(WitnessRequestAbortedError);
    expect(clock.pendingSleepers).toBe(0);
  });

  it("stops without a further sleep when a probe consumes the remaining budget", async () => {
    const clock = new FakeClock();
    let call = 0;
    const outcome = pollForTerminal({
      probe: async (signal) => {
        call += 1;
        if (call === 1) {
          return pendingValue();
        }
        // Sonde lente mais dans les temps : 4 s consommées sur le budget.
        await clock.timing.sleep(4_000, signal);
        return pendingValue();
      },
      isTerminal: isTerminalStatus,
      maxWaitSeconds: 5,
      timing: clock.timing,
    });
    await flushEventLoop(4);
    await driveUntilSettled(clock, outcome);
    const result = await outcome;

    expect(result.value).toEqual(pendingValue());
    expect(result.waitedSeconds).toBe(5);
    expect(clock.pendingSleepers).toBe(0);
  });
});
