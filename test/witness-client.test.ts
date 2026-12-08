import { afterEach, describe, expect, it, vi } from "vitest";

import { loadConfig, type WitnessConfig } from "../src/config.js";
import {
  projectToolError,
  WitnessPlatformError,
  WitnessRequestAbortedError,
} from "../src/errors.js";
import { PACKAGE_VERSION } from "../src/version.js";
import {
  createWitnessClient,
  type ApprovalStatusResponse,
  type BatchStatusResponse,
  type CreateApprovalInput,
  type CreateApprovalResponse,
  type WitnessClient,
  type WitnessRequestOptions,
} from "../src/witness-client.js";
import {
  fakeProblemBehavior,
  startFakeWitnessApi,
  type FakeWitnessApi,
} from "./fake-witness-api.js";

const CANARY_KEY = `gg_live_c4n4ry12_${"K".repeat(43)}`;
const CANARY_SUBJECT = "canary-subject-never-echo";

function testConfig(baseUrl: string): WitnessConfig {
  return loadConfig({
    WITNESS_API_KEY: CANARY_KEY,
    WITNESS_BASE_URL: baseUrl,
    WITNESS_ALLOWED_SUBJECTS: `["${CANARY_SUBJECT}"]`,
    WITNESS_ALLOW_INSECURE_LOCALHOST: "true",
  });
}

function clientFor(api: FakeWitnessApi): WitnessClient {
  return createWitnessClient(testConfig(api.url));
}

function createInput(): CreateApprovalInput {
  return {
    action: "payments.transfer",
    display_text: "Authorize the transfer shown in the console",
    context: { amount: 10 },
    subject_ref: CANARY_SUBJECT,
    ttl_seconds: 900,
    level: "standard",
    request_key: "request-key-1",
  };
}

function singleCreateBody() {
  return {
    approval_id: "apr_123",
    status: "pending",
    expires_at: "2026-12-08T00:00:00.000Z",
    delivery: "email",
    level: "standard",
  };
}

function approvalStatusBody() {
  return {
    approval_id: "apr_123",
    action: "payments.transfer",
    status: "approved",
    expires_at: "2026-12-08T00:00:00.000Z",
    decided_at: "2026-12-07T23:59:00.000Z",
    proof_id: "proof_123",
    delivery: {
      channel: "email",
      status: "sent",
      updated_at: "2026-12-07T23:58:00.000Z",
    },
  };
}

function batchStatusBody() {
  return {
    batch_id: "bat_123",
    action: "payments.transfer",
    status: "approved",
    required_count: 2,
    approvals_obtained: 2,
    expires_at: "2026-12-08T00:00:00.000Z",
    decided_at: "2026-12-07T23:59:00.000Z",
    envelope_proof_id: "proof_batch_123",
  };
}

async function projectError(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    const projected = projectToolError(error);
    expect(JSON.stringify(projected)).not.toContain(CANARY_KEY);
    if (error instanceof Error) {
      expect(error.message).not.toContain(CANARY_KEY);
    }
    return projected;
  }
  throw new Error("expected the client call to reject");
}

afterEach(() => {
  vi.useRealTimers();
});

describe("WitnessClient successful requests", () => {
  it("creates an approval with exact headers, idempotency key and forced email delivery", async () => {
    const api = await startFakeWitnessApi({
      routes: {
        "POST /v1/approvals": {
          kind: "json",
          status: 201,
          body: singleCreateBody(),
        },
      },
    });
    try {
      const result: CreateApprovalResponse =
        await clientFor(api).createApproval(createInput());
      const request = api.requests[0];
      const body: unknown = JSON.parse(request?.body ?? "null");

      expect(result).toEqual(singleCreateBody());
      expect(api.requests).toHaveLength(1);
      expect(request?.authorization).toBe(`Bearer ${CANARY_KEY}`);
      expect(request?.contentType).toBe("application/json");
      expect(api.requests[0]?.url).toBe("/v1/approvals");
      expect(request?.accept).toBe(
        "application/json, application/problem+json",
      );
      expect(request?.idempotencyKey).toBe("request-key-1");
      expect(request?.userAgent).toBe(`hcs-witness-mcp/${PACKAGE_VERSION}`);
      expect(body).toEqual({
        action: "payments.transfer",
        display_text: "Authorize the transfer shown in the console",
        context: { amount: 10 },
        subject_ref: CANARY_SUBJECT,
        ttl_seconds: 900,
        level: "standard",
        delivery: "email",
      });
    } finally {
      await api.close();
    }
  });

  it("creates and validates a batch response", async () => {
    const batchResponse = {
      batch_id: "bat_123",
      status: "pending",
      required_count: 2,
      expires_at: "2026-12-08T00:00:00.000Z",
      level: "enhanced",
      delivery: "email",
      approvals: [
        { subject_ref: "operator-1", approval_id: "apr_1" },
        { subject_ref: "operator-2", approval_id: "apr_2" },
      ],
    };
    const api = await startFakeWitnessApi({
      routes: {
        "POST /v1/approvals": {
          kind: "json",
          status: 201,
          body: batchResponse,
        },
      },
    });
    try {
      const { subject_ref: omittedSubjectRef, ...singleFreeInput } =
        createInput();
      expect(omittedSubjectRef).toBe(CANARY_SUBJECT);
      const input: CreateApprovalInput = {
        ...singleFreeInput,
        subject_refs: ["operator-1", "operator-2"],
      };
      const result: CreateApprovalResponse =
        await clientFor(api).createApproval(input);
      const body: unknown = JSON.parse(api.requests[0]?.body ?? "null");

      expect(result).toEqual(batchResponse);
      expect(body).toMatchObject({
        subject_refs: ["operator-1", "operator-2"],
        delivery: "email",
      });
      expect(body).not.toHaveProperty("subject_ref");
    } finally {
      await api.close();
    }
  });

  it("reads and validates an approval status", async () => {
    const api = await startFakeWitnessApi({
      routes: {
        "GET /v1/approvals/apr_123": {
          kind: "json",
          status: 200,
          body: approvalStatusBody(),
        },
      },
    });
    try {
      const result: ApprovalStatusResponse =
        await clientFor(api).getApproval("apr_123");

      expect(result).toEqual(approvalStatusBody());
      expect(api.requests).toHaveLength(1);
      expect(api.requests[0]?.authorization).toBe(`Bearer ${CANARY_KEY}`);
    } finally {
      await api.close();
    }
  });

  it("reads and validates a batch status, encoding the id in the path", async () => {
    const api = await startFakeWitnessApi({
      routes: {
        "GET /v1/batches/bat%20space": {
          kind: "json",
          status: 200,
          body: { ...batchStatusBody(), batch_id: "bat space" },
        },
      },
    });
    try {
      const result: BatchStatusResponse =
        await clientFor(api).getBatch("bat space");

      expect(result).toEqual({ ...batchStatusBody(), batch_id: "bat space" });
      expect(api.requests[0]?.url).toBe("/v1/batches/bat%20space");
    } finally {
      await api.close();
    }
  });
});

describe("WitnessClient RFC 9457 errors", () => {
  it.each([
    [401, "UNAUTHORIZED", "Unauthorized"],
    [403, "INSUFFICIENT_SCOPE", "Forbidden"],
    [404, "APPROVAL_NOT_FOUND", "Not Found"],
    [409, "SUBJECT_NOT_ENROLLED", "Conflict"],
    [422, "IDEMPOTENCY_KEY_REUSED", "Unprocessable Entity"],
  ])(
    "projects status %i as code and title only",
    async (status, code, title) => {
      const api = await startFakeWitnessApi({
        routes: {
          "GET /v1/approvals/apr_123": fakeProblemBehavior(status, code, title),
        },
      });
      try {
        const projected = await projectError(
          clientFor(api).getApproval("apr_123"),
        );

        expect(projected).toEqual({ code, title });
        expect(projected).not.toHaveProperty("detail");
        expect(projected).not.toHaveProperty("instance");
        expect(projected).not.toHaveProperty("request_id");
      } finally {
        await api.close();
      }
    },
  );

  it.each([
    [429, "RATE_LIMITED", "Too Many Requests", 17],
    [503, "SERVICE_UNAVAILABLE", "Service Unavailable", 5],
  ])(
    "projects status %i with Retry-After and performs no retry",
    async (status, code, title, retryAfter) => {
      const api = await startFakeWitnessApi({
        routes: {
          "GET /v1/approvals/apr_123": fakeProblemBehavior(
            status,
            code,
            title,
            retryAfter,
          ),
        },
      });
      try {
        const projected = await projectError(
          clientFor(api).getApproval("apr_123"),
        );

        expect(projected).toEqual({
          code,
          title,
          retry_after_seconds: retryAfter,
        });
        expect(api.requests).toHaveLength(1);
      } finally {
        await api.close();
      }
    },
  );
});

describe("WitnessClient unexpected responses and transport failures", () => {
  it("rejects malformed JSON as PLATFORM_UNEXPECTED_RESPONSE", async () => {
    const api = await startFakeWitnessApi({
      routes: {
        "GET /v1/approvals/apr_123": {
          kind: "raw",
          status: 200,
          contentType: "application/json",
          body: `{not-json-${CANARY_KEY}`,
        },
      },
    });
    try {
      expect(await projectError(clientFor(api).getApproval("apr_123"))).toEqual(
        {
          code: "PLATFORM_UNEXPECTED_RESPONSE",
          title: "Witness platform returned an unexpected response.",
        },
      );
    } finally {
      await api.close();
    }
  });

  it("rejects a response larger than 64 KiB", async () => {
    const oversized = `${JSON.stringify(approvalStatusBody())}${" ".repeat(65_536)}`;
    const api = await startFakeWitnessApi({
      routes: {
        "GET /v1/approvals/apr_123": {
          kind: "raw",
          status: 200,
          contentType: "application/json",
          body: oversized,
        },
      },
    });
    try {
      expect(
        await projectError(clientFor(api).getApproval("apr_123")),
      ).toMatchObject({
        code: "PLATFORM_UNEXPECTED_RESPONSE",
      });
    } finally {
      await api.close();
    }
  });

  it("rejects a valid JSON body with an unexpected schema", async () => {
    const api = await startFakeWitnessApi({
      routes: {
        "GET /v1/approvals/apr_123": {
          kind: "json",
          status: 200,
          body: { approval_id: "apr_123" },
        },
      },
    });
    try {
      expect(
        await projectError(clientFor(api).getApproval("apr_123")),
      ).toMatchObject({
        code: "PLATFORM_UNEXPECTED_RESPONSE",
      });
    } finally {
      await api.close();
    }
  });

  it("rejects a non-JSON content type", async () => {
    const api = await startFakeWitnessApi({
      routes: {
        "GET /v1/approvals/apr_123": {
          kind: "raw",
          status: 200,
          contentType: "text/plain",
          body: JSON.stringify(approvalStatusBody()),
        },
      },
    });
    try {
      expect(
        await projectError(clientFor(api).getApproval("apr_123")),
      ).toMatchObject({
        code: "PLATFORM_UNEXPECTED_RESPONSE",
      });
    } finally {
      await api.close();
    }
  });

  it("rejects an invalid Retry-After value on 429", async () => {
    const api = await startFakeWitnessApi({
      routes: {
        "GET /v1/approvals/apr_123": {
          kind: "json",
          status: 429,
          contentType: "application/problem+json",
          body: {
            type: "about:blank",
            title: "Too Many Requests",
            status: 429,
            code: "RATE_LIMITED",
          },
          headers: { "retry-after": "not-a-number" },
        },
      },
    });
    try {
      expect(
        await projectError(clientFor(api).getApproval("apr_123")),
      ).toMatchObject({
        code: "PLATFORM_UNEXPECTED_RESPONSE",
      });
    } finally {
      await api.close();
    }
  });

  it("treats approval_url in a creation response as UNEXPECTED_APPROVAL_URL without exposing it", async () => {
    const secretUrl = `https://witness.example.test/approve?secret=${CANARY_KEY}`;
    const api = await startFakeWitnessApi({
      routes: {
        "POST /v1/approvals": {
          kind: "json",
          status: 201,
          body: {
            ...singleCreateBody(),
            approval_url: secretUrl,
          },
        },
      },
    });
    try {
      const projected = await projectError(
        clientFor(api).createApproval(createInput()),
      );

      expect(projected).toEqual({
        code: "UNEXPECTED_APPROVAL_URL",
        title: "Witness platform returned an approval URL.",
      });
      expect(JSON.stringify(projected)).not.toContain(secretUrl);
      expect(JSON.stringify(projected)).not.toContain(CANARY_KEY);
    } finally {
      await api.close();
    }
  });

  it("detects approval_url even when nested in batch members", async () => {
    const api = await startFakeWitnessApi({
      routes: {
        "POST /v1/approvals": {
          kind: "json",
          status: 201,
          body: {
            batch_id: "bat_123",
            status: "pending",
            required_count: 2,
            expires_at: "2026-12-08T00:00:00.000Z",
            level: "standard",
            delivery: "email",
            approvals: [
              { subject_ref: "operator-1", approval_id: "apr_1" },
              {
                subject_ref: "operator-2",
                approval_id: "apr_2",
                approval_url: "https://witness.example.test/forbidden",
              },
            ],
          },
        },
      },
    });
    try {
      expect(
        await projectError(clientFor(api).createApproval(createInput())),
      ).toMatchObject({
        code: "UNEXPECTED_APPROVAL_URL",
      });
    } finally {
      await api.close();
    }
  });

  it("never follows a redirect and never sends the key to the redirect target", async () => {
    const target = await startFakeWitnessApi();
    const origin = await startFakeWitnessApi({
      routes: {
        "GET /v1/approvals/apr_123": {
          kind: "redirect",
          location: `${target.url}/v1/approvals/apr_123`,
        },
      },
    });
    try {
      const projected = await projectError(
        clientFor(origin).getApproval("apr_123"),
      );

      expect(projected).toMatchObject({ code: "PLATFORM_UNEXPECTED_RESPONSE" });
      expect(origin.requests).toHaveLength(1);
      expect(target.requests).toHaveLength(0);
      expect(JSON.stringify(projected)).not.toContain(CANARY_KEY);
    } finally {
      await origin.close();
      await target.close();
    }
  });

  it("maps a connection cut to PLATFORM_UNREACHABLE without retry", async () => {
    const api = await startFakeWitnessApi({
      routes: {
        "GET /v1/approvals/apr_123": { kind: "destroy" },
      },
    });
    try {
      expect(await projectError(clientFor(api).getApproval("apr_123"))).toEqual(
        {
          code: "PLATFORM_UNREACHABLE",
          title: "Witness platform is unreachable.",
        },
      );
      expect(api.requests).toHaveLength(1);
    } finally {
      await api.close();
    }
  });

  it("maps a closed port to PLATFORM_UNREACHABLE", async () => {
    const api = await startFakeWitnessApi();
    const url = api.url;
    await api.close();

    expect(
      await projectError(
        clientFor({
          url,
          requests: [],
          close: () => Promise.resolve(),
        }).getApproval("apr_123"),
      ),
    ).toEqual({
      code: "PLATFORM_UNREACHABLE",
      title: "Witness platform is unreachable.",
    });
  });
});

describe("WitnessClient timeout and cancellation", () => {
  it("times out a hanging response after 10 seconds on a piloted clock and leaves no timer", async () => {
    const api = await startFakeWitnessApi({
      routes: {
        "GET /v1/approvals/apr_123": { kind: "hang" },
      },
    });
    vi.useFakeTimers();
    try {
      const promise = clientFor(api).getApproval("apr_123");
      const rejection = expect(promise).rejects.toMatchObject({
        code: "PLATFORM_TIMEOUT",
      });

      await vi.advanceTimersByTimeAsync(10_000);
      await rejection;
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
      await api.close();
    }
  });

  it("honours external cancellation and leaves no timer", async () => {
    const api = await startFakeWitnessApi({
      routes: {
        "GET /v1/approvals/apr_123": { kind: "hang" },
      },
    });
    vi.useFakeTimers();
    try {
      const controller = new AbortController();
      const requestOptions: WitnessRequestOptions = {
        signal: controller.signal,
      };
      const promise = clientFor(api).getApproval("apr_123", requestOptions);
      controller.abort();

      await expect(promise).rejects.toBeInstanceOf(WitnessRequestAbortedError);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
      await api.close();
    }
  });

  it("rejects an already aborted signal before any network call", async () => {
    const api = await startFakeWitnessApi();
    try {
      const controller = new AbortController();
      controller.abort();

      await expect(
        clientFor(api).getApproval("apr_123", { signal: controller.signal }),
      ).rejects.toBeInstanceOf(WitnessRequestAbortedError);
      expect(api.requests).toHaveLength(0);
    } finally {
      await api.close();
    }
  });
});

describe("WitnessClient secret containment guards", () => {
  it("redacts the API key when the platform reflects it in an error code or title", async () => {
    const api = await startFakeWitnessApi({
      routes: {
        "GET /v1/approvals/apr_123": {
          kind: "json",
          status: 401,
          contentType: "application/problem+json",
          body: {
            type: "about:blank",
            title: `Unauthorized using ${CANARY_KEY}`,
            status: 401,
            code: `UNAUTHORIZED_${CANARY_KEY}`,
          },
        },
      },
    });
    try {
      const projected = await projectError(
        clientFor(api).getApproval("apr_123"),
      );

      expect(JSON.stringify(projected)).not.toContain(CANARY_KEY);
      expect(projected).toEqual({
        code: "UNAUTHORIZED_[redacted]",
        title: "Unauthorized using [redacted]",
      });
    } finally {
      await api.close();
    }
  });

  it("rejects a successful response that reflects the API key", async () => {
    const api = await startFakeWitnessApi({
      routes: {
        "GET /v1/approvals/apr_123": {
          kind: "json",
          status: 200,
          body: { ...approvalStatusBody(), proof_id: `proof_${CANARY_KEY}` },
        },
      },
    });
    try {
      expect(
        await projectError(clientFor(api).getApproval("apr_123")),
      ).toMatchObject({
        code: "PLATFORM_UNEXPECTED_RESPONSE",
      });
    } finally {
      await api.close();
    }
  });
});

describe("canary secret containment", () => {
  it("never writes the key to stdout, stderr, errors or projections on representative error paths", async () => {
    const stdoutSpy = vi
      .spyOn(process.stdout, "write")
      .mockImplementation(() => true);
    const stderrSpy = vi
      .spyOn(process.stderr, "write")
      .mockImplementation(() => true);
    const collected: string[] = [];

    try {
      const api = await startFakeWitnessApi({
        routes: {
          "GET /v1/approvals/apr_401": {
            kind: "json",
            status: 401,
            contentType: "application/problem+json",
            body: {
              type: "about:blank",
              title: "Unauthorized",
              status: 401,
              detail: `detail containing ${CANARY_KEY}`,
              instance: `/secret/${CANARY_KEY}`,
              request_id: CANARY_KEY,
              code: "UNAUTHORIZED",
            },
          },
          "GET /v1/approvals/apr_malformed": {
            kind: "raw",
            status: 200,
            contentType: "application/json",
            body: `{broken-${CANARY_KEY}`,
          },
        },
      });

      try {
        for (const id of ["apr_401", "apr_malformed"]) {
          try {
            await clientFor(api).getApproval(id);
          } catch (error) {
            collected.push(JSON.stringify(projectToolError(error)));
            if (error instanceof Error) {
              collected.push(error.message);
            }
            if (error instanceof WitnessPlatformError) {
              collected.push(String(error.status));
            }
          }
        }
      } finally {
        await api.close();
      }

      for (const output of [...stdoutSpy.mock.calls, ...stderrSpy.mock.calls]) {
        collected.push(JSON.stringify(output));
      }

      const serialized = collected.join("\n");
      expect(serialized).not.toContain(CANARY_KEY);
      expect(stdoutSpy).not.toHaveBeenCalled();
      expect(stderrSpy).not.toHaveBeenCalled();
    } finally {
      stdoutSpy.mockRestore();
      stderrSpy.mockRestore();
    }
  });
});

describe("WitnessClient additional failure branches", () => {
  it("sends no optional ttl or level when absent from the creation input", async () => {
    const api = await startFakeWitnessApi({
      routes: {
        "POST /v1/approvals": {
          kind: "json",
          status: 201,
          body: singleCreateBody(),
        },
      },
    });
    try {
      const {
        ttl_seconds: omittedTtlSeconds,
        level: omittedLevel,
        ...minimalInput
      } = createInput();
      expect(omittedTtlSeconds).toBe(900);
      expect(omittedLevel).toBe("standard");
      await clientFor(api).createApproval(minimalInput);
      const body: unknown = JSON.parse(api.requests[0]?.body ?? "null");

      expect(body).not.toHaveProperty("ttl_seconds");
      expect(body).not.toHaveProperty("level");
    } finally {
      await api.close();
    }
  });

  it("keeps a 429 without Retry-After as an error without retry_after_seconds", async () => {
    const api = await startFakeWitnessApi({
      routes: {
        "GET /v1/approvals/apr_123": fakeProblemBehavior(
          429,
          "RATE_LIMITED",
          "Too Many Requests",
        ),
      },
    });
    try {
      expect(await projectError(clientFor(api).getApproval("apr_123"))).toEqual(
        {
          code: "RATE_LIMITED",
          title: "Too Many Requests",
        },
      );
    } finally {
      await api.close();
    }
  });

  it("rejects a numerically unsafe Retry-After value", async () => {
    const api = await startFakeWitnessApi({
      routes: {
        "GET /v1/approvals/apr_123": {
          kind: "json",
          status: 503,
          contentType: "application/problem+json",
          body: {
            type: "about:blank",
            title: "Service Unavailable",
            status: 503,
            code: "SERVICE_UNAVAILABLE",
          },
          headers: { "retry-after": "9007199254740993" },
        },
      },
    });
    try {
      expect(
        await projectError(clientFor(api).getApproval("apr_123")),
      ).toMatchObject({
        code: "PLATFORM_UNEXPECTED_RESPONSE",
      });
    } finally {
      await api.close();
    }
  });

  it("rejects an error body that is not valid RFC 9457 for the status", async () => {
    const api = await startFakeWitnessApi({
      routes: {
        "GET /v1/approvals/apr_123": {
          kind: "json",
          status: 409,
          contentType: "application/problem+json",
          body: { title: "Conflict", status: 409 },
        },
      },
    });
    try {
      expect(
        await projectError(clientFor(api).getApproval("apr_123")),
      ).toMatchObject({
        code: "PLATFORM_UNEXPECTED_RESPONSE",
      });
    } finally {
      await api.close();
    }
  });

  it("rejects a non-expected 2xx status even with a JSON body", async () => {
    const api = await startFakeWitnessApi({
      routes: {
        "GET /v1/approvals/apr_123": {
          kind: "json",
          status: 202,
          body: approvalStatusBody(),
        },
      },
    });
    try {
      expect(
        await projectError(clientFor(api).getApproval("apr_123")),
      ).toMatchObject({
        code: "PLATFORM_UNEXPECTED_RESPONSE",
      });
    } finally {
      await api.close();
    }
  });

  it("handles a null response body as unexpected", async () => {
    const fetchImpl: typeof fetch = () =>
      Promise.resolve(
        new Response(null, {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    const client = createWitnessClient(
      testConfig("https://witness.example.test"),
      {
        fetchImpl,
      },
    );

    expect(await projectError(client.getApproval("apr_123"))).toMatchObject({
      code: "PLATFORM_UNEXPECTED_RESPONSE",
    });
  });

  it("maps a non-TypeError fetch failure to unreachable", async () => {
    const fetchImpl: typeof fetch = () => {
      throw new Error("generic injected failure");
    };
    const client = createWitnessClient(
      testConfig("https://witness.example.test"),
      {
        fetchImpl,
      },
    );

    expect(await projectError(client.getApproval("apr_123"))).toEqual({
      code: "PLATFORM_UNREACHABLE",
      title: "Witness platform is unreachable.",
    });
  });

  it("rejects pre-aborted creation and batch calls before any timer or network call", async () => {
    const api = await startFakeWitnessApi();
    try {
      const createController = new AbortController();
      const batchController = new AbortController();
      createController.abort();
      batchController.abort();

      await expect(
        clientFor(api).createApproval(createInput(), {
          signal: createController.signal,
        }),
      ).rejects.toBeInstanceOf(WitnessRequestAbortedError);
      await expect(
        clientFor(api).getBatch("bat_123", { signal: batchController.signal }),
      ).rejects.toBeInstanceOf(WitnessRequestAbortedError);
      expect(api.requests).toHaveLength(0);
    } finally {
      await api.close();
    }
  });
});
