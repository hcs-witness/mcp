import { z } from "zod";

export const HTTP_TIMEOUT_SECONDS = 10;
export const DEFAULT_MAX_WAIT_SECONDS = 30;
export const MAX_WAIT_SECONDS = 120;

export const TOOL_NAMES = Object.freeze([
  "request_human_approval",
  "wait_for_approval_decision",
] as const);

const actionSchema = z.string().regex(/^[a-z0-9]+(?:\.[a-z0-9_]+){1,5}$/);

const subjectRefSchema = z.string().min(1).max(256);

export const requestHumanApprovalInputSchema = z
  .strictObject({
    action: actionSchema,
    display_text: z.string().min(1).max(500),
    context: z.record(z.string(), z.unknown()),
    subject_ref: subjectRefSchema.optional(),
    subject_refs: z.array(subjectRefSchema).min(2).max(5).optional(),
    ttl_seconds: z.number().int().min(60).max(3600).optional(),
    level: z.enum(["standard", "enhanced"]).optional(),
    request_key: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,128}$/)
      .optional(),
  })
  .superRefine((value, issueContext) => {
    const hasSingleSubject = value.subject_ref !== undefined;
    const hasBatchSubjects = value.subject_refs !== undefined;
    if (hasSingleSubject === hasBatchSubjects) {
      issueContext.addIssue({
        code: "custom",
        message: "exactly one of subject_ref or subject_refs is required",
      });
    }
    if (
      value.subject_refs !== undefined &&
      new Set(value.subject_refs).size !== value.subject_refs.length
    ) {
      issueContext.addIssue({
        code: "custom",
        message: "subject_refs must be unique",
      });
    }
  });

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
