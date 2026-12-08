import { describe, expect, it } from "vitest";

import {
  DEFAULT_MAX_WAIT_SECONDS,
  HTTP_TIMEOUT_SECONDS,
  MAX_WAIT_SECONDS,
  TOOL_NAMES,
  waitForApprovalDecisionInputSchema,
} from "../src/tool-contract.js";

describe("tool surface constants", () => {
  it("freezes the documented timeout and tool names", () => {
    expect(HTTP_TIMEOUT_SECONDS).toBe(10);
    expect(MAX_WAIT_SECONDS).toBe(120);
    expect(TOOL_NAMES).toEqual([
      "request_human_approval",
      "wait_for_approval_decision",
    ]);
    expect(Object.isFrozen(TOOL_NAMES)).toBe(true);
  });
});

describe("waitForApprovalDecisionInputSchema", () => {
  it("accepts an approval id and applies the default bounded wait", () => {
    const parsed = waitForApprovalDecisionInputSchema.parse({
      approval_id: "apr_123",
    });

    expect(parsed.max_wait_seconds).toBe(DEFAULT_MAX_WAIT_SECONDS);
  });

  it("accepts a batch id with an explicit zero wait", () => {
    const parsed = waitForApprovalDecisionInputSchema.parse({
      batch_id: "bat_123",
      max_wait_seconds: 0,
    });

    expect(parsed.max_wait_seconds).toBe(0);
  });

  it.each([
    ["both ids", { approval_id: "apr_123", batch_id: "bat_123" }],
    ["negative wait", { approval_id: "apr_123", max_wait_seconds: -1 }],
    ["wait above maximum", { approval_id: "apr_123", max_wait_seconds: 121 }],
    ["fractional wait", { approval_id: "apr_123", max_wait_seconds: 1.5 }],
  ])("rejects %s", (_name, candidate) => {
    expect(
      waitForApprovalDecisionInputSchema.safeParse(candidate).success,
    ).toBe(false);
  });

  it("rejects missing ids", () => {
    expect(waitForApprovalDecisionInputSchema.safeParse({}).success).toBe(
      false,
    );
  });
});
