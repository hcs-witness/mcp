import { describe, expect, it } from "vitest";

import { runStartup } from "../src/startup.js";

const CANARY_KEY = `gg_live_c4n4ry12_${"K".repeat(43)}`;

function validEnvironment(): NodeJS.ProcessEnv {
  return {
    WITNESS_API_KEY: CANARY_KEY,
    WITNESS_BASE_URL: "https://witness.example.test",
    WITNESS_ALLOWED_SUBJECTS: '["operator-1"]',
  };
}

function runCaptured(environment: NodeJS.ProcessEnv): {
  exitCode: number;
  stderr: string;
} {
  const chunks: string[] = [];
  const exitCode = runStartup(environment, (text) => {
    chunks.push(text);
  });
  return { exitCode, stderr: chunks.join("") };
}

describe("runStartup", () => {
  it.each(["WITNESS_API_KEY", "WITNESS_BASE_URL", "WITNESS_ALLOWED_SUBJECTS"])(
    "refuses startup when %s is missing without echoing a value",
    (name) => {
      const environment = Object.fromEntries(
        Object.entries(validEnvironment()).filter(([key]) => key !== name),
      );

      const result = runCaptured(environment);

      expect(result.exitCode).toBe(1);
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

      expect(result.exitCode).toBe(1);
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

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toBe(
      "hcs-witness-mcp: CONFIG_INVALID configuration could not be loaded\n",
    );
    expect(result.stderr).not.toContain("getter failure");
  });

  it("does not start any tool even with a valid configuration in this lot", () => {
    const result = runCaptured(validEnvironment());

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("stdio transport is not implemented yet");
    expect(result.stderr).not.toContain(CANARY_KEY);
    expect(result.stderr).not.toContain("operator-1");
  });
});
