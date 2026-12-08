import { describe, expect, it } from "vitest";

import {
  ConfigError,
  LOCAL_ERROR_CODES,
  McpLocalError,
  projectToolError,
  WitnessPlatformError,
} from "../src/errors.js";

describe("projectToolError", () => {
  it("exposes exactly the required local error codes", () => {
    expect(LOCAL_ERROR_CODES).toEqual([
      "SUBJECT_NOT_ALLOWED",
      "INVALID_SUBJECT_SELECTION",
      "INVALID_ID_SELECTION",
      "CONFIG_INVALID",
      "PLATFORM_UNREACHABLE",
      "PLATFORM_TIMEOUT",
      "PLATFORM_UNEXPECTED_RESPONSE",
      "UNEXPECTED_APPROVAL_URL",
    ]);
  });

  it.each([...LOCAL_ERROR_CODES])(
    "projects local error %s as code and title",
    (code) => {
      const projected = projectToolError(new McpLocalError(code));

      expect(projected.code).toBe(code);
      expect(projected.title.length).toBeGreaterThan(0);
      expect(projected).not.toHaveProperty("detail");
      expect(projected).not.toHaveProperty("instance");
      expect(projected).not.toHaveProperty("request_id");
    },
  );

  it("projects a platform error without detail, instance or request id", () => {
    const projected = projectToolError(
      new WitnessPlatformError(409, "SUBJECT_NOT_ENROLLED", "Conflict", 7),
    );

    expect(projected).toEqual({
      code: "SUBJECT_NOT_ENROLLED",
      title: "Conflict",
      retry_after_seconds: 7,
    });
  });

  it("projects a configuration error without naming the value", () => {
    const projected = projectToolError(
      new ConfigError("WITNESS_API_KEY", "has an invalid format"),
    );

    expect(projected).toEqual({
      code: "CONFIG_INVALID",
      title: "Invalid configuration.",
    });
  });

  it("fails closed to PLATFORM_UNREACHABLE for an unknown error", () => {
    expect(projectToolError(new Error("untrusted internal message"))).toEqual({
      code: "PLATFORM_UNREACHABLE",
      title: "Witness platform is unreachable.",
    });
  });
});
