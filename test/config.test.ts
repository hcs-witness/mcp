import { describe, expect, it } from "vitest";

import { loadConfig, type EnvironmentValues } from "../src/config.js";
import { ConfigError } from "../src/errors.js";

const CANARY_KEY = `gg_live_c4n4ry12_${"K".repeat(43)}`;

function validEnvironment(
  overrides: EnvironmentValues = {},
): EnvironmentValues {
  return {
    WITNESS_API_KEY: CANARY_KEY,
    WITNESS_BASE_URL: "https://witness.example.test",
    WITNESS_ALLOWED_SUBJECTS: '["operator-1","operator-2"]',
    ...overrides,
  };
}

function expectConfigError(
  environment: EnvironmentValues,
  variable: string,
): ConfigError {
  try {
    loadConfig(environment);
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigError);
    if (!(error instanceof ConfigError)) {
      throw new Error("expected ConfigError");
    }
    expect(error.variable).toBe(variable);
    expect(error.message).toContain(variable);
    return error;
  }
  throw new Error("expected loadConfig to reject the environment");
}

describe("loadConfig", () => {
  it("accepts a valid strict https configuration", () => {
    const config = loadConfig(validEnvironment());

    expect(config.baseUrl).toBe("https://witness.example.test");
    expect(config.allowedSubjects).toEqual(["operator-1", "operator-2"]);
    expect(config.allowInsecureLocalhost).toBe(false);
    expect(config.apiKey).toBe(CANARY_KEY);
  });

  it("accepts an explicitly written default port as part of the origin", () => {
    const config = loadConfig(
      validEnvironment({
        WITNESS_BASE_URL: "https://witness.example.test:443",
      }),
    );

    expect(config.baseUrl).toBe("https://witness.example.test");
  });

  it.each(["WITNESS_API_KEY", "WITNESS_BASE_URL", "WITNESS_ALLOWED_SUBJECTS"])(
    "rejects missing required variable %s without echoing a value",
    (name) => {
      const environment = Object.fromEntries(
        Object.entries(validEnvironment()).filter(([key]) => key !== name),
      );

      const error = expectConfigError(environment, name);

      expect(error.message).not.toContain(CANARY_KEY);
      expect(error.message).not.toContain("operator-1");
    },
  );

  it.each([
    "gg_live_short_secret",
    `gg_live_c4n4ry12_${"K".repeat(42)}`,
    `gg_live_c4n4ry1_${"K".repeat(43)}`,
    `gg_live_c4n4ry12_${"K".repeat(44)}`,
    `gg_live_c4n4ry12_${"K".repeat(42)}!`,
  ])("rejects an API key with invalid format", (apiKey) => {
    const error = expectConfigError(
      validEnvironment({ WITNESS_API_KEY: apiKey }),
      "WITNESS_API_KEY",
    );

    expect(error.message).not.toContain(apiKey);
  });

  it.each([
    "not-a-url",
    "https:witness.example.test",
    "https://witness\t.example.test",
    "https://witness.example.test\n",
    "https://witness.example.test/v1",
    "https://witness.example.test/?x=1",
    "https://witness.example.test/#fragment",
    "https://witness.example.test/foo/..",
    "https://witness.example.test/%2e%2e",
    "https://witness.example.test\\",
    "https://witness.example.test\\v1",
    "https://@witness.example.test",
    "https://:@witness.example.test",
    "https://user@witness.example.test",
    "https://user:password@witness.example.test",
  ])("rejects non-origin base URL %s", (baseUrl) => {
    const error = expectConfigError(
      validEnvironment({ WITNESS_BASE_URL: baseUrl }),
      "WITNESS_BASE_URL",
    );

    expect(error.message).not.toContain(baseUrl);
  });

  it.each([
    "http://witness.example.test",
    "http://localhost:43123",
    "http://127.0.0.1:43123",
    "http://[::1]:43123",
  ])("rejects http without the exact explicit flag: %s", (baseUrl) => {
    expectConfigError(
      validEnvironment({ WITNESS_BASE_URL: baseUrl }),
      "WITNESS_BASE_URL",
    );
  });

  it.each(["false", "TRUE", "1", "yes", ""])(
    'rejects an insecure localhost flag other than exact "true": %s',
    (flag) => {
      expectConfigError(
        validEnvironment({
          WITNESS_BASE_URL: "http://localhost:43123",
          WITNESS_ALLOW_INSECURE_LOCALHOST: flag,
        }),
        "WITNESS_ALLOW_INSECURE_LOCALHOST",
      );
    },
  );

  it.each([
    ["localhost", "http://localhost:43123"],
    ["IPv4 loopback", "http://127.0.0.1:43123"],
    ["IPv6 loopback", "http://[::1]:43123"],
  ])("accepts http on %s only with the exact flag", (_name, baseUrl) => {
    const config = loadConfig(
      validEnvironment({
        WITNESS_BASE_URL: baseUrl,
        WITNESS_ALLOW_INSECURE_LOCALHOST: "true",
      }),
    );

    expect(config.baseUrl).toBe(baseUrl);
    expect(config.allowInsecureLocalhost).toBe(true);
  });

  it("still rejects http on another host with the flag", () => {
    expectConfigError(
      validEnvironment({
        WITNESS_BASE_URL: "http://witness.example.test",
        WITNESS_ALLOW_INSECURE_LOCALHOST: "true",
      }),
      "WITNESS_BASE_URL",
    );
  });

  it.each([
    "not-json",
    "{}",
    "[]",
    "[null]",
    "[1]",
    '[""]',
    `["${"x".repeat(257)}"]`,
    '["operator-1","operator-1"]',
  ])("rejects invalid allowed subjects JSON %s", (subjects) => {
    const error = expectConfigError(
      validEnvironment({ WITNESS_ALLOWED_SUBJECTS: subjects }),
      "WITNESS_ALLOWED_SUBJECTS",
    );

    expect(error.message).not.toContain("operator-1");
    expect(error.message).not.toContain("x".repeat(257));
  });
});
