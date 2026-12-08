import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

import {
  McpLocalError,
  WitnessRequestAbortedError,
  projectToolError,
} from "../errors.js";
import type { ToolErrorProjection } from "../errors.js";
import type { PollTiming } from "../polling.js";
import { pollForTerminal } from "../polling.js";
import {
  DEFAULT_MAX_WAIT_SECONDS,
  MAX_WAIT_SECONDS,
} from "../tool-contract.js";
import type {
  ApprovalStatusResponse,
  BatchStatusResponse,
  WitnessClient,
} from "../witness-client.js";

const waitStatusSchema = z.enum([
  "pending",
  "deciding",
  "approved",
  "denied",
  "failed",
  "expired",
]);

/* Exclusivité approval_id/batch_id volontairement absente du schéma :
 * c'est une règle locale de l'outil (INVALID_ID_SELECTION), pas une erreur
 * de validation de protocole. */
export const waitForApprovalDecisionInputSchema = z.strictObject({
  approval_id: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Identifier of a single approval; exactly one of approval_id or batch_id is required.",
    ),
  batch_id: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Identifier of an approval batch; exactly one of approval_id or batch_id is required.",
    ),
  max_wait_seconds: z
    .number()
    .int()
    .min(0)
    .max(MAX_WAIT_SECONDS)
    .default(DEFAULT_MAX_WAIT_SECONDS)
    .describe(
      "Maximum time to wait for a terminal decision, in seconds; 0 performs a single immediate read.",
    ),
});

const approvalDecisionOutputSchema = z.strictObject({
  kind: z.literal("approval"),
  approval_id: z.string().min(1),
  status: waitStatusSchema,
  proof_id: z.string().min(1).optional(),
  expires_at: z.string().min(1),
  waited_seconds: z.number().int().nonnegative(),
});

const batchDecisionOutputSchema = z.strictObject({
  kind: z.literal("batch"),
  batch_id: z.string().min(1),
  status: waitStatusSchema,
  required_count: z.number().int().positive(),
  approvals_obtained: z.number().int().nonnegative(),
  envelope_proof_id: z.string().min(1).optional(),
  expires_at: z.string().min(1),
  waited_seconds: z.number().int().nonnegative(),
});

export const waitForApprovalDecisionOutputSchema = z.union([
  approvalDecisionOutputSchema,
  batchDecisionOutputSchema,
]);

type WaitForApprovalDecisionInput = z.infer<
  typeof waitForApprovalDecisionInputSchema
>;
type WaitForApprovalDecisionOutput = z.infer<
  typeof waitForApprovalDecisionOutputSchema
>;

export interface WaitForApprovalDecisionDeps {
  readonly witnessClient: WitnessClient;
  readonly timing?: PollTiming;
}

interface WaitToolContext {
  readonly signal: AbortSignal;
  readonly progressToken?: string | number;
  readonly notify?: (progress: number, total: number) => void;
}

const TOOL_DESCRIPTION =
  "Reads the state of an approval request created with " +
  "request_human_approval, or waits for its decision for a bounded time. " +
  "When the wait expires, the tool returns pending without error and can " +
  "be called again. approved means a human approved; the executing system " +
  "must verify the proof designated by proof_id before acting. This tool " +
  "executes nothing and never returns the proof.";

const SUCCESS_TEXT = "The decision state is returned in structured content.";
const ERROR_TEXT = "The decision state could not be retrieved.";

const TERMINAL_STATUSES: ReadonlySet<string> = new Set([
  "approved",
  "denied",
  "failed",
  "expired",
]);

function errorToolResult(projection: ToolErrorProjection): CallToolResult {
  return {
    isError: true,
    content: [{ type: "text", text: ERROR_TEXT }],
    structuredContent: projection,
  };
}

function validateIdSelection(
  input: WaitForApprovalDecisionInput,
): McpLocalError | null {
  if ((input.approval_id === undefined) === (input.batch_id === undefined)) {
    return new McpLocalError("INVALID_ID_SELECTION");
  }
  return null;
}

function approvalToOutput(
  value: ApprovalStatusResponse,
  waitedSeconds: number,
): WaitForApprovalDecisionOutput {
  return {
    kind: "approval",
    approval_id: value.approval_id,
    status: value.status,
    ...(value.proof_id === undefined ? {} : { proof_id: value.proof_id }),
    expires_at: value.expires_at,
    waited_seconds: waitedSeconds,
  };
}

function batchToOutput(
  value: BatchStatusResponse,
  waitedSeconds: number,
): WaitForApprovalDecisionOutput {
  return {
    kind: "batch",
    batch_id: value.batch_id,
    status: value.status,
    required_count: value.required_count,
    approvals_obtained: value.approvals_obtained,
    ...(value.envelope_proof_id === undefined
      ? {}
      : { envelope_proof_id: value.envelope_proof_id }),
    expires_at: value.expires_at,
    waited_seconds: waitedSeconds,
  };
}

async function handleWaitForApprovalDecision(
  input: WaitForApprovalDecisionInput,
  deps: WaitForApprovalDecisionDeps,
  context: WaitToolContext,
): Promise<CallToolResult> {
  try {
    const selectionError = validateIdSelection(input);
    if (selectionError !== null) {
      throw selectionError;
    }

    type StatusValue = ApprovalStatusResponse | BatchStatusResponse;
    const approvalId = input.approval_id;
    const batchId = input.batch_id;
    const probe: (signal: AbortSignal) => Promise<StatusValue> =
      approvalId !== undefined
        ? (signal) => deps.witnessClient.getApproval(approvalId, { signal })
        : (signal) =>
            deps.witnessClient.getBatch(batchId as string, { signal });

    const outcome = await pollForTerminal({
      probe,
      isTerminal: (value) => TERMINAL_STATUSES.has(value.status),
      maxWaitSeconds: input.max_wait_seconds,
      signal: context.signal,
      ...(context.progressToken === undefined || context.notify === undefined
        ? {}
        : { onProgress: context.notify }),
      ...(deps.timing === undefined ? {} : { timing: deps.timing }),
    });

    const structuredContent =
      "approval_id" in outcome.value
        ? approvalToOutput(outcome.value, outcome.waitedSeconds)
        : batchToOutput(outcome.value, outcome.waitedSeconds);

    return {
      content: [{ type: "text", text: SUCCESS_TEXT }],
      structuredContent,
    };
  } catch (error) {
    if (error instanceof WitnessRequestAbortedError) {
      // Requête annulée par le client : sa réponse est de toute façon
      // ignorée ; il n'existe pas de projection fidèle pour ce cas.
      throw error;
    }
    return errorToolResult(projectToolError(error));
  }
}

export function registerWaitForApprovalDecisionTool(
  server: McpServer,
  deps: WaitForApprovalDecisionDeps,
): void {
  server.registerTool(
    "wait_for_approval_decision",
    {
      description: TOOL_DESCRIPTION,
      inputSchema: waitForApprovalDecisionInputSchema,
      outputSchema: waitForApprovalDecisionOutputSchema,
    },
    (args, ctx) => {
      const progressToken = ctx.mcpReq._meta?.progressToken;
      return handleWaitForApprovalDecision(args, deps, {
        signal: ctx.mcpReq.signal,
        ...(progressToken === undefined
          ? {}
          : {
              progressToken,
              notify: (progress, total) => {
                ctx.mcpReq
                  .notify({
                    method: "notifications/progress",
                    params: { progressToken, progress, total },
                  })
                  .catch(() => {
                    // La progression est une aide facultative : une
                    // notification perdue ne doit jamais casser l'attente.
                  });
              },
            }),
      });
    },
  );
}
