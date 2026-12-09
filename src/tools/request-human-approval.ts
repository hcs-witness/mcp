import { randomUUID } from "node:crypto";

import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

import { McpLocalError, projectToolError } from "../errors.js";
import type { ToolErrorProjection } from "../errors.js";
import type {
  CreateApprovalResponse,
  WitnessClient,
} from "../witness-client.js";

const CONTEXT_MAX_BYTES = 16 * 1024;

const actionSchema = z.string().regex(/^[a-z0-9]+(?:\.[a-z0-9_]+){1,5}$/);
const subjectRefSchema = z.string().min(1).max(256);

/* subject_ref/subject_refs exclusivity is deliberately absent from the
 * schema: it is a local rule of the tool (INVALID_SUBJECT_SELECTION), not a
 * protocol validation error. The uniqueness of subject_refs, on the other
 * hand, is a property of the declared schema ("2-5 distinct"). */
export const requestHumanApprovalInputSchema = z
  .strictObject({
    action: actionSchema,
    display_text: z.string().min(1).max(500),
    context: z.record(z.string(), z.unknown()),
    subject_ref: subjectRefSchema
      .optional()
      .describe(
        "Reference of the single deciding subject; exactly one of subject_ref or subject_refs is required.",
      ),
    subject_refs: z
      .array(subjectRefSchema)
      .min(2)
      .max(5)
      .optional()
      .describe(
        "References of the batch deciding subjects; exactly one of subject_ref or subject_refs is required.",
      ),
    ttl_seconds: z.number().int().min(60).max(3600).optional(),
    level: z.enum(["standard", "enhanced"]).optional(),
    request_key: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,128}$/)
      .optional(),
  })
  .superRefine((value, issueContext) => {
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

const approvalOutputSchema = z.strictObject({
  kind: z.literal("approval"),
  approval_id: z.string().min(1),
  status: z.literal("pending"),
  expires_at: z.string().min(1),
  level: z.enum(["standard", "enhanced"]),
  delivery: z.literal("email"),
});

const batchOutputSchema = z.strictObject({
  kind: z.literal("batch"),
  batch_id: z.string().min(1),
  status: z.literal("pending"),
  required_count: z.number().int().positive(),
  expires_at: z.string().min(1),
  level: z.enum(["standard", "enhanced"]),
  delivery: z.literal("email"),
});

export const requestHumanApprovalOutputSchema = z.union([
  approvalOutputSchema,
  batchOutputSchema,
]);

type RequestHumanApprovalInput = z.infer<
  typeof requestHumanApprovalInputSchema
>;
type RequestHumanApprovalOutput = z.infer<
  typeof requestHumanApprovalOutputSchema
>;

export interface RequestHumanApprovalDeps {
  readonly witnessClient: WitnessClient;
  readonly allowedSubjects: readonly string[];
}

const TOOL_DESCRIPTION =
  "Sends a human approval request to HCS Witness. A human decides alone, " +
  "on their own device, from the link received by email. The agent cannot " +
  "approve or deny, never receives the link, and must wait for the decision " +
  "with wait_for_approval_decision. display_text is the exact text shown " +
  "to the human and must faithfully describe the action.";

const SUCCESS_TEXT = "The approval request has been sent for human decision.";
const ERROR_TEXT = "The approval request could not be completed.";

type SortedJsonValue =
  | null
  | boolean
  | number
  | string
  | readonly SortedJsonValue[]
  | { readonly [key: string]: SortedJsonValue };

function sortKeysRecursively(value: unknown): SortedJsonValue {
  if (Array.isArray(value)) {
    return value.map((entry) => sortKeysRecursively(entry));
  }
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record)
        .sort()
        .map((key) => [key, sortKeysRecursively(record[key])]),
    );
  }
  return value as SortedJsonValue;
}

function canonicalContextBytes(context: Record<string, unknown>): number {
  const serialized = JSON.stringify(sortKeysRecursively(context));
  return new TextEncoder().encode(serialized).length;
}

function errorToolResult(projection: ToolErrorProjection): CallToolResult {
  return {
    isError: true,
    content: [{ type: "text", text: ERROR_TEXT }],
    structuredContent: projection,
  };
}

function toOutput(
  response: CreateApprovalResponse,
): RequestHumanApprovalOutput {
  if ("approval_id" in response) {
    return {
      kind: "approval",
      approval_id: response.approval_id,
      status: response.status,
      expires_at: response.expires_at,
      level: response.level,
      delivery: response.delivery,
    };
  }
  return {
    kind: "batch",
    batch_id: response.batch_id,
    status: response.status,
    required_count: response.required_count,
    expires_at: response.expires_at,
    level: response.level,
    delivery: response.delivery,
  };
}

function validateSubjectSelection(
  input: RequestHumanApprovalInput,
  allowedSubjects: readonly string[],
): McpLocalError | null {
  const single = input.subject_ref;
  const batch = input.subject_refs;
  if ((single === undefined) === (batch === undefined)) {
    return new McpLocalError("INVALID_SUBJECT_SELECTION");
  }
  const refs: readonly string[] = [
    ...(single === undefined ? [] : [single]),
    ...(batch ?? []),
  ];
  const allowed = new Set(allowedSubjects);
  if (refs.some((ref) => !allowed.has(ref))) {
    return new McpLocalError("SUBJECT_NOT_ALLOWED");
  }
  return null;
}

async function handleRequestHumanApproval(
  input: RequestHumanApprovalInput,
  deps: RequestHumanApprovalDeps,
): Promise<CallToolResult> {
  try {
    const selectionError = validateSubjectSelection(
      input,
      deps.allowedSubjects,
    );
    if (selectionError !== null) {
      throw selectionError;
    }
    if (canonicalContextBytes(input.context) > CONTEXT_MAX_BYTES) {
      return errorToolResult({
        code: "CONTEXT_TOO_LARGE",
        title: "Bad Request",
      });
    }

    const requestKey = input.request_key ?? randomUUID();
    const response = await deps.witnessClient.createApproval({
      action: input.action,
      display_text: input.display_text,
      context: input.context,
      ...(input.subject_ref === undefined
        ? {}
        : { subject_ref: input.subject_ref }),
      ...(input.subject_refs === undefined
        ? {}
        : { subject_refs: input.subject_refs }),
      ...(input.ttl_seconds === undefined
        ? {}
        : { ttl_seconds: input.ttl_seconds }),
      ...(input.level === undefined ? {} : { level: input.level }),
      request_key: requestKey,
    });

    return {
      content: [{ type: "text", text: SUCCESS_TEXT }],
      structuredContent: toOutput(response),
    };
  } catch (error) {
    return errorToolResult(projectToolError(error));
  }
}

export function registerRequestHumanApprovalTool(
  server: McpServer,
  deps: RequestHumanApprovalDeps,
): void {
  server.registerTool(
    "request_human_approval",
    {
      description: TOOL_DESCRIPTION,
      inputSchema: requestHumanApprovalInputSchema,
      outputSchema: requestHumanApprovalOutputSchema,
    },
    (args) => handleRequestHumanApproval(args, deps),
  );
}
