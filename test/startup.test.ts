import { describe, expect, it } from "vitest";

import {
  runStartup,
  type StartupOutcome,
  type StdioServeFunction,
} from "../src/startup.js";

const CANARY_KEY = `gg_live_c4n4ry12_${"K".repeat(43)}`;

function validEnvironment(): NodeJS.ProcessEnv {
  return {
    WITNESS_API_KEY: CANARY_KEY,
    WITNESS_BASE_URL: "https://witness.example.test",
    WITNESS_ALLOWED_SUBJECTS: '["operator-1"]',
  };
}

function runCaptured(environment: NodeJS.ProcessEnv): {
  outcome: StartupOutcome;
  stderr: string;
} {
  const chunks: string[] = [];
  const outcome = runStartup(environment, (text) => {
    chunks.push(text);
  });
  return { outcome, stderr: chunks.join("") };
}

function fakeServe(): {
  serve: StdioServeFunction;
  calls: { factoryReturnsServer: boolean; hasOnerror?: boolean };
  state: { closed: boolean; factoryCalled: boolean };
} {
  const state = { closed: false, factoryCalled: false };
  const calls: { factoryReturnsServer: boolean; hasOnerror?: boolean } = {
    factoryReturnsServer: false,
  };
  const serve: StdioServeFunction = (factory, options) => {
    state.factoryCalled = true;
    calls.factoryReturnsServer = typeof factory() === "object";
    calls.hasOnerror = typeof options.onerror === "function";
    return {
      close: () => {
        state.closed = true;
        return Promise.resolve();
      },
    };
  };
  return { serve, calls, state };
}

describe("runStartup configuration failures", () => {
  it.each(["WITNESS_API_KEY", "WITNESS_BASE_URL", "WITNESS_ALLOWED_SUBJECTS"])(
    "refuses startup when %s is missing without echoing a value",
    (name) => {
      const environment = Object.fromEntries(
        Object.entries(validEnvironment()).filter(([key]) => key !== name),
      );

      const result = runCaptured(environment);

      expect(result.outcome).toEqual({ kind: "failed", exitCode: 1 });
      expect(result.stderr).toContain(name);
      expect(result.stderr).toContain("CONFIG_INVALID");
      expect(result.stderr).not.toContain(CANARY_KEY);
      expect(result.stderr).not.toContain("operator-1");
    },
  );

  it.each([
    ["WITNESS_API_KEY", `gg_live_c4n4ry12_${"X".repeat(42)}!`],
    ["WITNESS_BASE_URL", "http://witness.example.test"],
    ["WITNESS_ALLOWED_SUBJECTS", "not-json"],
    ["WITNESS_ALLOW_INSECURE_LOCALHOST", "false"],
  ] as const)(
    "refuses startup when %s is invalid without echoing its value",
    (name, invalidValue) => {
      const result = runCaptured({
        ...validEnvironment(),
        [name]: invalidValue,
      });

      expect(result.outcome).toEqual({ kind: "failed", exitCode: 1 });
      expect(result.stderr).toContain(name);
      expect(result.stderr).not.toContain(invalidValue);
      expect(result.stderr).not.toContain(CANARY_KEY);
      expect(result.stderr).not.toContain("operator-1");
    },
  );

  it("uses the generic startup message for a non-configuration failure", () => {
    const environment: NodeJS.ProcessEnv = {};
    Object.defineProperty(environment, "WITNESS_API_KEY", {
      enumerable: true,
      get() {
        throw new Error("getter failure");
      },
    });

    const result = runCaptured(environment);

    expect(result.outcome).toEqual({ kind: "failed", exitCode: 1 });
    expect(result.stderr).toBe(
      "hcs-witness-mcp: CONFIG_INVALID configuration could not be loaded\n",
    );
    expect(result.stderr).not.toContain("getter failure");
  });
});

describe("runStartup serving", () => {
  it("serves the runtime server on stdio with a valid configuration", async () => {
    const { serve, calls, state } = fakeServe();
    const chunks: string[] = [];

    const outcome = runStartup(
      validEnvironment(),
      (text) => {
        chunks.push(text);
      },
      serve,
    );

    expect(outcome.kind).toBe("running");
    expect(state.factoryCalled).toBe(true);
    expect(calls.factoryReturnsServer).toBe(true);
    expect(calls.hasOnerror).toBe(true);
    expect(chunks.join("")).not.toContain(CANARY_KEY);
    expect(chunks.join("")).not.toContain("operator-1");

    if (outcome.kind === "running") {
      await outcome.close();
    }
    expect(state.closed).toBe(true);
  });

  it("writes transport errors to stderr without the key", () => {
    let capturedOnerror: ((error: Error) => void) | undefined;
    const serve: StdioServeFunction = (_factory, options) => {
      capturedOnerror = options.onerror;
      return { close: () => Promise.resolve() };
    };
    const chunks: string[] = [];

    runStartup(
      validEnvironment(),
      (text) => {
        chunks.push(text);
      },
      serve,
    );

    capturedOnerror?.(new Error("transport exploded"));
    expect(chunks.join("")).toContain("hcs-witness-mcp: transport exploded");
    expect(chunks.join("")).not.toContain(CANARY_KEY);
  });
});
