import { z } from "zod";

import type { WitnessConfig } from "./config.js";
import {
  McpLocalError,
  WitnessPlatformError,
  WitnessRequestAbortedError,
} from "./errors.js";
import { HTTP_TIMEOUT_SECONDS } from "./tool-contract.js";
import { PACKAGE_VERSION } from "./version.js";

const MAX_RESPONSE_BYTES = 64 * 1024;
const REQUEST_TIMEOUT_MS = HTTP_TIMEOUT_SECONDS * 1000;

export interface WitnessRequestOptions {
  readonly signal?: AbortSignal;
}

export interface CreateApprovalInput {
  readonly action: string;
  readonly display_text: string;
  readonly context: Record<string, unknown>;
  readonly subject_ref?: string;
  readonly subject_refs?: readonly string[];
  readonly ttl_seconds?: number;
  readonly level?: "standard" | "enhanced";
  readonly request_key: string;
}

const levelSchema = z.enum(["standard", "enhanced"]);
const statusSchema = z.enum([
  "pending",
  "deciding",
  "approved",
  "denied",
  "failed",
  "expired",
]);
const rfc3339StringSchema = z.string().min(1);

const createSingleApprovalResponseSchema = z.strictObject({
  approval_id: z.string().min(1),
  status: z.literal("pending"),
  expires_at: rfc3339StringSchema,
  delivery: z.literal("email"),
  level: levelSchema,
});

const createBatchResponseSchema = z.strictObject({
  batch_id: z.string().min(1),
  status: z.literal("pending"),
  required_count: z.number().int().min(2).max(5),
  expires_at: rfc3339StringSchema,
  level: levelSchema,
  delivery: z.literal("email"),
  approvals: z
    .array(
      z.strictObject({
        subject_ref: z.string().min(1).max(256),
        approval_id: z.string().min(1),
      }),
    )
    .min(2)
    .max(5),
});

const createApprovalResponseSchema = z.union([
  createSingleApprovalResponseSchema,
  createBatchResponseSchema,
]);

const approvalStatusResponseSchema = z.strictObject({
  approval_id: z.string().min(1),
  action: z.string().min(1),
  status: statusSchema,
  expires_at: rfc3339StringSchema,
  decided_at: rfc3339StringSchema.optional(),
  proof_id: z.string().min(1).optional(),
  approvals_obtained: z.number().int().nonnegative().optional(),
  approvals_required: z.number().int().positive().optional(),
  delivery: z
    .strictObject({
      channel: z.literal("email"),
      status: z.enum(["pending", "sent", "dead"]),
      updated_at: rfc3339StringSchema,
    })
    .optional(),
});

const batchStatusResponseSchema = z.strictObject({
  batch_id: z.string().min(1),
  action: z.string().min(1),
  status: statusSchema,
  required_count: z.number().int().positive(),
  approvals_obtained: z.number().int().nonnegative(),
  expires_at: rfc3339StringSchema,
  decided_at: rfc3339StringSchema.optional(),
  envelope_proof_id: z.string().min(1).optional(),
});

const problemDetailsSchema = z.looseObject({
  type: z.string().min(1),
  title: z.string().min(1),
  status: z.number().int(),
  code: z.string().min(1),
});

export type CreateApprovalResponse = z.infer<
  typeof createApprovalResponseSchema
>;
export type ApprovalStatusResponse = z.infer<
  typeof approvalStatusResponseSchema
>;
export type BatchStatusResponse = z.infer<typeof batchStatusResponseSchema>;

export interface WitnessClient {
  createApproval(
    input: CreateApprovalInput,
    options?: WitnessRequestOptions,
  ): Promise<CreateApprovalResponse>;
  getApproval(
    approvalId: string,
    options?: WitnessRequestOptions,
  ): Promise<ApprovalStatusResponse>;
  getBatch(
    batchId: string,
    options?: WitnessRequestOptions,
  ): Promise<BatchStatusResponse>;
}

export interface WitnessClientOptions {
  readonly fetchImpl?: typeof fetch;
}

function unexpectedResponse(): McpLocalError {
  return new McpLocalError("PLATFORM_UNEXPECTED_RESPONSE");
}

function unreachable(): McpLocalError {
  return new McpLocalError("PLATFORM_UNREACHABLE");
}

function isRedirectFailure(error: unknown): boolean {
  if (!(error instanceof TypeError)) {
    return false;
  }
  const cause = (error as { readonly cause?: unknown }).cause;
  return cause instanceof Error && cause.message.includes("redirect");
}

function isSignalAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

async function runWithTimeout<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  externalSignal: AbortSignal | undefined,
): Promise<T> {
  if (isSignalAborted(externalSignal)) {
    throw new WitnessRequestAbortedError();
  }

  const controller = new AbortController();
  const timeoutState = { timedOut: false };
  const timeout = setTimeout(() => {
    timeoutState.timedOut = true;
    controller.abort();
  }, REQUEST_TIMEOUT_MS);
  const abortFromCaller = (): void => {
    controller.abort();
  };
  externalSignal?.addEventListener("abort", abortFromCaller, { once: true });

  try {
    return await operation(controller.signal);
  } catch (error) {
    if (
      error instanceof McpLocalError ||
      error instanceof WitnessPlatformError ||
      error instanceof WitnessRequestAbortedError
    ) {
      throw error;
    }
    if (timeoutState.timedOut) {
      throw new McpLocalError("PLATFORM_TIMEOUT");
    }
    if (isSignalAborted(externalSignal)) {
      throw new WitnessRequestAbortedError();
    }
    if (isRedirectFailure(error)) {
      throw unexpectedResponse();
    }
    throw unreachable();
  } finally {
    clearTimeout(timeout);
    externalSignal?.removeEventListener("abort", abortFromCaller);
  }
}

async function readResponseText(response: Response): Promise<string> {
  if (response.body === null) {
    return "";
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let totalBytes = 0;
  let text = "";

  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    totalBytes += value.byteLength;
    if (totalBytes > MAX_RESPONSE_BYTES) {
      try {
        await reader.cancel();
      } catch {
        // La coupure du flux est déjà signalée comme réponse inattendue.
      }
      throw unexpectedResponse();
    }
    text += decoder.decode(value, { stream: true });
  }
  text += decoder.decode();
  return text;
}

function assertJsonContentType(response: Response): void {
  const contentType = response.headers.get("content-type");
  const mediaType = contentType?.split(";", 1)[0]?.trim().toLowerCase();
  if (
    mediaType !== "application/json" &&
    mediaType !== "application/problem+json"
  ) {
    throw unexpectedResponse();
  }
}

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body) as unknown;
  } catch {
    throw unexpectedResponse();
  }
}

function containsApprovalUrl(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some((entry) => containsApprovalUrl(entry));
  }
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  if (Object.prototype.hasOwnProperty.call(record, "approval_url")) {
    return true;
  }
  return Object.values(record).some((entry) => containsApprovalUrl(entry));
}

function parseJsonOrThrow(body: string): unknown {
  const parsed = parseJson(body);
  if (containsApprovalUrl(parsed)) {
    throw new McpLocalError("UNEXPECTED_APPROVAL_URL");
  }
  return parsed;
}

function containsStringValue(value: unknown, searched: string): boolean {
  if (typeof value === "string") {
    return value.includes(searched);
  }
  if (Array.isArray(value)) {
    return value.some((entry) => containsStringValue(entry, searched));
  }
  if (typeof value !== "object" || value === null) {
    return false;
  }
  return Object.values(value).some((entry) =>
    containsStringValue(entry, searched),
  );
}

function redactApiKey(value: string, apiKey: string): string {
  return value.split(apiKey).join("[redacted]");
}

interface RetryAfterResult {
  readonly valid: boolean;
  readonly value?: number;
}

function retryAfterSeconds(response: Response): RetryAfterResult {
  if (response.status !== 429 && response.status !== 503) {
    return { valid: true };
  }
  const raw = response.headers.get("retry-after");
  if (raw === null) {
    return { valid: true };
  }
  if (!/^\d+$/.test(raw.trim())) {
    return { valid: false };
  }
  const value = Number(raw.trim());
  if (!Number.isSafeInteger(value) || value < 0) {
    return { valid: false };
  }
  return { valid: true, value };
}

interface JsonRequestOptions<T> {
  readonly method: "GET" | "POST";
  readonly path: string;
  readonly expectedStatus: number;
  readonly schema: z.ZodType<T>;
  readonly body?: Record<string, unknown>;
  readonly idempotencyKey?: string;
  readonly signal?: AbortSignal;
}

export function createWitnessClient(
  config: WitnessConfig,
  options: WitnessClientOptions = {},
): WitnessClient {
  const fetchImpl = options.fetchImpl ?? fetch;
  const baseUrl = config.baseUrl;

  async function executeJsonRequest<T>(
    request: JsonRequestOptions<T>,
  ): Promise<T> {
    return runWithTimeout(async (signal) => {
      const headers: Record<string, string> = {
        accept: "application/json, application/problem+json",
        authorization: `Bearer ${config.apiKey}`,
        "user-agent": `hcs-witness-mcp/${PACKAGE_VERSION}`,
      };
      if (request.body !== undefined) {
        headers["content-type"] = "application/json";
      }
      if (request.idempotencyKey !== undefined) {
        headers["idempotency-key"] = request.idempotencyKey;
      }

      const response = await fetchImpl(`${baseUrl}${request.path}`, {
        method: request.method,
        headers,
        ...(request.body === undefined
          ? {}
          : { body: JSON.stringify(request.body) }),
        redirect: "error",
        signal,
      });
      const responseText = await readResponseText(response);
      assertJsonContentType(response);
      const parsed = parseJsonOrThrow(responseText);

      if (response.status === request.expectedStatus) {
        const validated = request.schema.safeParse(parsed);
        if (!validated.success) {
          throw unexpectedResponse();
        }
        if (containsStringValue(validated.data, config.apiKey)) {
          throw unexpectedResponse();
        }
        return validated.data;
      }

      if (response.status >= 400) {
        const problem = problemDetailsSchema.safeParse(parsed);
        if (!problem.success || problem.data.status !== response.status) {
          throw unexpectedResponse();
        }
        const retryAfter = retryAfterSeconds(response);
        if (!retryAfter.valid) {
          throw unexpectedResponse();
        }
        throw new WitnessPlatformError(
          response.status,
          redactApiKey(problem.data.code, config.apiKey),
          redactApiKey(problem.data.title, config.apiKey),
          retryAfter.value,
        );
      }

      throw unexpectedResponse();
    }, request.signal);
  }

  return {
    createApproval(input, requestOptions = {}) {
      const { request_key: requestKey, ...approval } = input;
      const body: Record<string, unknown> = {
        action: approval.action,
        display_text: approval.display_text,
        context: approval.context,
        delivery: "email",
      };
      if (approval.subject_ref !== undefined) {
        body.subject_ref = approval.subject_ref;
      }
      if (approval.subject_refs !== undefined) {
        body.subject_refs = [...approval.subject_refs];
      }
      if (approval.ttl_seconds !== undefined) {
        body.ttl_seconds = approval.ttl_seconds;
      }
      if (approval.level !== undefined) {
        body.level = approval.level;
      }

      return executeJsonRequest({
        method: "POST",
        path: "/v1/approvals",
        expectedStatus: 201,
        schema: createApprovalResponseSchema,
        body,
        idempotencyKey: requestKey,
        ...(requestOptions.signal === undefined
          ? {}
          : { signal: requestOptions.signal }),
      });
    },

    getApproval(approvalId, requestOptions = {}) {
      return executeJsonRequest({
        method: "GET",
        path: `/v1/approvals/${encodeURIComponent(approvalId)}`,
        expectedStatus: 200,
        schema: approvalStatusResponseSchema,
        ...(requestOptions.signal === undefined
          ? {}
          : { signal: requestOptions.signal }),
      });
    },

    getBatch(batchId, requestOptions = {}) {
      return executeJsonRequest({
        method: "GET",
        path: `/v1/batches/${encodeURIComponent(batchId)}`,
        expectedStatus: 200,
        schema: batchStatusResponseSchema,
        ...(requestOptions.signal === undefined
          ? {}
          : { signal: requestOptions.signal }),
      });
    },
  };
}
