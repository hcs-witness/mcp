import { describe, expect, it } from "vitest";

import { missingRequiredEnvironmentVariables } from "../src/environment.js";

describe("missingRequiredEnvironmentVariables", () => {
  it("returns every required variable when the environment is empty", () => {
    expect(missingRequiredEnvironmentVariables({})).toEqual([
      "WITNESS_API_KEY",
      "WITNESS_BASE_URL",
      "WITNESS_ALLOWED_SUBJECTS",
    ]);
  });

  it("treats an empty value as missing", () => {
    expect(
      missingRequiredEnvironmentVariables({
        WITNESS_API_KEY: "",
        WITNESS_BASE_URL: "https://witness.example.test",
        WITNESS_ALLOWED_SUBJECTS: "[]",
      }),
    ).toEqual(["WITNESS_API_KEY"]);
  });

  it("returns nothing when all required variables are present", () => {
    expect(
      missingRequiredEnvironmentVariables({
        WITNESS_API_KEY: "gg_live_test_secret",
        WITNESS_BASE_URL: "https://witness.example.test",
        WITNESS_ALLOWED_SUBJECTS: '["subject"]',
      }),
    ).toEqual([]);
  });
});
