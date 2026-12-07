import { describe, expect, it } from "vitest";

import {
  DEFAULT_MAX_WAIT_SECONDS,
  HTTP_TIMEOUT_SECONDS,
  MAX_WAIT_SECONDS,
  requestHumanApprovalInputSchema,
  TOOL_NAMES,
  waitForApprovalDecisionInputSchema,
} from "../src/tool-contract.js";

const validRequest = {
  action: "payments.transfer",
  display_text: "Authorize the transfer shown in the console",
  context: {},
  subject_ref: "operator-1",
};

describe("tool surface constants", () => {
  it("exposes exactly the two final tool names", () => {
    expect(TOOL_NAMES).toEqual([
      "request_human_approval",
      "wait_for_approval_decision",
    ]);
    expect(HTTP_TIMEOUT_SECONDS).toBe(10);
    expect(DEFAULT_MAX_WAIT_SECONDS).toBe(30);
    expect(MAX_WAIT_SECONDS).toBe(120);
  });
});

describe("requestHumanApprovalInputSchema", () => {
  it("accepts a minimal valid single-subject request", () => {
    const parsed = requestHumanApprovalInputSchema.parse(validRequest);

    expect(parsed.action).toBe("payments.transfer");
  });

  it("accepts a complete valid batch request", () => {
    const parsed = requestHumanApprovalInputSchema.parse({
      ...validRequest,
      subject_ref: undefined,
      subject_refs: ["operator-1", "operator-2"],
      ttl_seconds: 3600,
      level: "enhanced",
      request_key: "request-key_123",
    });

    expect(parsed.subject_refs).toEqual(["operator-1", "operator-2"]);
  });

  it.each([
    ["uppercase action", { action: "Payments.transfer" }],
    ["single segment action", { action: "payments" }],
    ["underscore in first action segment", { action: "pay_ments.transfer" }],
    ["empty display text", { display_text: "" }],
    ["single batch subject", { subject_refs: ["operator-1"] }],
    ["duplicate batch subjects", { subject_refs: ["a", "a"] }],
    ["ttl below the platform minimum", { ttl_seconds: 59 }],
    ["ttl above the email maximum", { ttl_seconds: 3601 }],
    ["invalid request key", { request_key: "with space" }],
  ])("rejects %s", (_name, change) => {
    const candidate = { ...validRequest, ...change };
    expect(requestHumanApprovalInputSchema.safeParse(candidate).success).toBe(
      false,
    );
  });

  it("rejects missing or duplicate subject selection", () => {
    const missing = { ...validRequest };
    delete (missing as { subject_ref?: string }).subject_ref;
    expect(requestHumanApprovalInputSchema.safeParse(missing).success).toBe(
      false,
    );

    expect(
      requestHumanApprovalInputSchema.safeParse({
        ...validRequest,
        subject_refs: ["operator-1", "operator-2"],
      }).success,
    ).toBe(false);
  });

  it("rejects unknown input properties", () => {
    expect(
      requestHumanApprovalInputSchema.safeParse({
        ...validRequest,
        approval_url: "https://example.invalid/link",
      }).success,
    ).toBe(false);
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
