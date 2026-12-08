import { z } from "zod";

export const HTTP_TIMEOUT_SECONDS = 10;
export const DEFAULT_MAX_WAIT_SECONDS = 30;
export const MAX_WAIT_SECONDS = 120;

export const TOOL_NAMES = Object.freeze([
  "request_human_approval",
  "wait_for_approval_decision",
] as const);

export const waitForApprovalDecisionInputSchema = z
  .strictObject({
    approval_id: z.string().min(1).optional(),
    batch_id: z.string().min(1).optional(),
    max_wait_seconds: z
      .number()
      .int()
      .min(0)
      .max(MAX_WAIT_SECONDS)
      .default(DEFAULT_MAX_WAIT_SECONDS),
  })
  .superRefine((value, issueContext) => {
    if ((value.approval_id !== undefined) === (value.batch_id !== undefined)) {
      issueContext.addIssue({
        code: "custom",
        message: "exactly one of approval_id or batch_id is required",
      });
    }
  });
