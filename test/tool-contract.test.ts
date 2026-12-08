import { describe, expect, it } from "vitest";

import {
  DEFAULT_MAX_WAIT_SECONDS,
  HTTP_TIMEOUT_SECONDS,
  MAX_WAIT_SECONDS,
  TOOL_NAMES,
} from "../src/tool-contract.js";

describe("tool surface constants", () => {
  it("freezes the documented timeout, wait bounds and tool names", () => {
    expect(HTTP_TIMEOUT_SECONDS).toBe(10);
    expect(DEFAULT_MAX_WAIT_SECONDS).toBe(30);
    expect(MAX_WAIT_SECONDS).toBe(120);
    expect(TOOL_NAMES).toEqual([
      "request_human_approval",
      "wait_for_approval_decision",
    ]);
    expect(Object.isFrozen(TOOL_NAMES)).toBe(true);
  });
});
