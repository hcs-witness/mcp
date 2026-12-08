import { describe, expect, it, vi } from "vitest";

import { loadConfig } from "../src/config.js";
import {
  MCP_SERVER_NAME,
  MCP_SERVER_VERSION,
  createWitnessMcpServer,
} from "../src/mcp.js";
import {
  requestHumanApprovalInputSchema,
  requestHumanApprovalOutputSchema,
} from "../src/tools/request-human-approval.js";
import { createWitnessClient } from "../src/witness-client.js";
import {
  fakeProblemBehavior,
  startFakeWitnessApi,
  type FakeWitnessApi,
} from "./fake-witness-api.js";
import { McpTestClient, type ToolCallOutcome } from "./mcp-harness.js";

const CANARY_KEY = `gg_live_c4n4ry12_${"K".repeat(43)}`;
const ALLOWED_SUBJECTS = ["operator-1", "operator-2"];

function singleCreateBody() {
  return {
    approval_id: "apr_123",
    status: "pending",
    expires_at: "2026-12-08T00:00:00.000Z",
    delivery: "email",
    level: "standard",
  };
}

function batchCreateBody() {
  return {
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
}

function validInput(): Record<string, unknown> {
  return {
    action: "payments.transfer",
    display_text: "Authorize the transfer shown to the human",
    context: { amount: 10, currency: "EUR" },
    subject_ref: "operator-1",
  };
}

async function harnessFor(
  api: FakeWitnessApi,
): Promise<{ mcp: McpTestClient; close: () => Promise<void> }> {
  const config = loadConfig({
    WITNESS_API_KEY: CANARY_KEY,
    WITNESS_BASE_URL: api.url,
    WITNESS_ALLOWED_SUBJECTS: JSON.stringify(ALLOWED_SUBJECTS),
    WITNESS_ALLOW_INSECURE_LOCALHOST: "true",
  });
  const witnessClient = createWitnessClient(config);
  const server = createWitnessMcpServer({
    witnessClient,
    allowedSubjects: config.allowedSubjects,
  });
  const mcp = await McpTestClient.connect(server);
  return {
    mcp,
    close: async () => {
      await mcp.close();
      await api.close();
    },
  };
}

function serializedOutcome(outcome: ToolCallOutcome): string {
  return JSON.stringify(outcome);
}

describe("request_human_approval tool surface", () => {
  it("lists exactly request_human_approval with a sober exact description", async () => {
    const api = await startFakeWitnessApi();
    const { mcp, close } = await harnessFor(api);
    try {
      const listed = (await mcp.listTools()) as {
        tools: readonly {
          name: string;
          description?: string;
          inputSchema?: unknown;
        }[];
      };

      expect(listed.tools.map((tool) => tool.name).sort()).toEqual([
        "request_human_approval",
        "wait_for_approval_decision",
      ]);
      const description = listed.tools[0]?.description ?? "";
      expect(description).toContain("A human decides alone");
      expect(description).toContain("never receives the link");
      expect(description).toContain("wait_for_approval_decision");
      expect(description).toContain("display_text is the exact text");
      expect(description).not.toContain("inviolable");
      expect(JSON.stringify(listed.tools[0]?.inputSchema)).not.toContain(
        "approval_url",
      );
    } finally {
      await close();
    }
  });

  it("creates a single approval with delivery email and the provided request_key", async () => {
    const api = await startFakeWitnessApi({
      routes: {
        "POST /v1/approvals": {
          kind: "json",
          status: 201,
          body: singleCreateBody(),
        },
      },
    });
    const { mcp, close } = await harnessFor(api);
    try {
      const outcome = await mcp.callTool("request_human_approval", {
        ...validInput(),
        ttl_seconds: 900,
        level: "enhanced",
        request_key: "fixed-key-1",
      });

      expect(outcome.error).toBeUndefined();
      expect(outcome.result?.isError).toBeUndefined();
      expect(outcome.result?.structuredContent).toEqual({
        kind: "approval",
        approval_id: "apr_123",
        status: "pending",
        expires_at: "2026-12-08T00:00:00.000Z",
        level: "standard",
        delivery: "email",
      });
      expect(
        requestHumanApprovalOutputSchema.safeParse(
          outcome.result?.structuredContent,
        ).success,
      ).toBe(true);
      expect(outcome.result?.content?.[0]?.text).toBe(
        "The approval request has been sent for human decision.",
      );

      const request = api.requests[0];
      const body: unknown = JSON.parse(request?.body ?? "null");
      expect(request?.idempotencyKey).toBe("fixed-key-1");
      expect(body).toEqual({
        action: "payments.transfer",
        display_text: "Authorize the transfer shown to the human",
        context: { amount: 10, currency: "EUR" },
        subject_ref: "operator-1",
        ttl_seconds: 900,
        level: "enhanced",
        delivery: "email",
      });
    } finally {
      await close();
    }
  });

  it("generates an idempotency key when request_key is absent", async () => {
    const api = await startFakeWitnessApi({
      routes: {
        "POST /v1/approvals": {
          kind: "json",
          status: 201,
          body: singleCreateBody(),
        },
      },
    });
    const { mcp, close } = await harnessFor(api);
    try {
      const outcome = await mcp.callTool(
        "request_human_approval",
        validInput(),
      );

      expect(outcome.result?.isError).toBeUndefined();
      expect(api.requests[0]?.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    } finally {
      await close();
    }
  });

  it("creates a batch without echoing member approvals", async () => {
    const api = await startFakeWitnessApi({
      routes: {
        "POST /v1/approvals": {
          kind: "json",
          status: 201,
          body: batchCreateBody(),
        },
      },
    });
    const { mcp, close } = await harnessFor(api);
    try {
      const input: Record<string, unknown> = {
        ...validInput(),
        subject_refs: ["operator-1", "operator-2"],
      };
      delete input.subject_ref;
      const outcome = await mcp.callTool("request_human_approval", input);

      expect(outcome.result?.structuredContent).toEqual({
        kind: "batch",
        batch_id: "bat_123",
        status: "pending",
        required_count: 2,
        expires_at: "2026-12-08T00:00:00.000Z",
        level: "enhanced",
        delivery: "email",
      });
      expect(serializedOutcome(outcome)).not.toContain("apr_1");
      const body: unknown = JSON.parse(api.requests[0]?.body ?? "null");
      expect(body).toMatchObject({
        subject_refs: ["operator-1", "operator-2"],
        delivery: "email",
      });
    } finally {
      await close();
    }
  });

  it.each([
    ["single", { subject_ref: "outsider-1" }],
    ["batch", { subject_refs: ["operator-1", "outsider-2"] }],
  ])(
    "rejects a subject outside the allowed list (%s) with zero network call",
    async (_name, subjectChange) => {
      const api = await startFakeWitnessApi();
      const { mcp, close } = await harnessFor(api);
      try {
        const input: Record<string, unknown> = {
          ...validInput(),
          ...subjectChange,
        };
        if ("subject_refs" in subjectChange) {
          delete input.subject_ref;
        }
        const outcome = await mcp.callTool("request_human_approval", input);

        expect(outcome.result?.isError).toBe(true);
        expect(outcome.result?.structuredContent).toEqual({
          code: "SUBJECT_NOT_ALLOWED",
          title: "Subject is not allowed.",
        });
        expect(api.requests).toHaveLength(0);
      } finally {
        await close();
      }
    },
  );

  it.each([
    ["both fields", { subject_refs: ["operator-1", "operator-2"] }],
    ["no field", {}],
  ])(
    "rejects an invalid subject selection (%s) with zero network call",
    async (_name, change) => {
      const api = await startFakeWitnessApi();
      const { mcp, close } = await harnessFor(api);
      try {
        const input = { ...validInput(), ...change };
        if (_name === "no field") {
          delete (input as { subject_ref?: unknown }).subject_ref;
        }
        const outcome = await mcp.callTool("request_human_approval", input);

        expect(outcome.result?.isError).toBe(true);
        expect(outcome.result?.structuredContent).toEqual({
          code: "INVALID_SUBJECT_SELECTION",
          title: "Invalid subject selection.",
        });
        expect(api.requests).toHaveLength(0);
      } finally {
        await close();
      }
    },
  );

  it("rejects an oversized context with zero network call", async () => {
    const api = await startFakeWitnessApi();
    const { mcp, close } = await harnessFor(api);
    try {
      const outcome = await mcp.callTool("request_human_approval", {
        ...validInput(),
        context: { blob: "x".repeat(17 * 1024) },
      });

      expect(outcome.result?.isError).toBe(true);
      expect(outcome.result?.structuredContent).toEqual({
        code: "CONTEXT_TOO_LARGE",
        title: "Bad Request",
      });
      expect(api.requests).toHaveLength(0);
    } finally {
      await close();
    }
  });
});

describe("request_human_approval idempotency", () => {
  it("replays the same request_key with the same body and rejects a different one", async () => {
    const api = await startFakeWitnessApi({
      routes: {
        "POST /v1/approvals": {
          kind: "idempotent-create",
          body: singleCreateBody(),
        },
      },
    });
    const { mcp, close } = await harnessFor(api);
    try {
      const input = { ...validInput(), request_key: "replay-key-1" };
      const first = await mcp.callTool("request_human_approval", input);
      const second = await mcp.callTool("request_human_approval", input);

      expect(first.result?.structuredContent).toEqual(
        second.result?.structuredContent,
      );
      expect(api.requests).toHaveLength(2);
      expect(api.requests[0]?.idempotencyKey).toBe("replay-key-1");
      expect(api.requests[1]?.idempotencyKey).toBe("replay-key-1");

      const conflicting = await mcp.callTool("request_human_approval", {
        ...validInput(),
        context: { amount: 11 },
        request_key: "replay-key-1",
      });
      expect(conflicting.result?.isError).toBe(true);
      expect(conflicting.result?.structuredContent).toEqual({
        code: "IDEMPOTENCY_KEY_REUSED",
        title: "Unprocessable Content",
      });
    } finally {
      await close();
    }
  });
});

describe("request_human_approval approval_url traps", () => {
  it.each([
    [
      "single response",
      {
        ...singleCreateBody(),
        approval_url: "https://witness.example.test/secret-link-single",
      },
      "https://witness.example.test/secret-link-single",
    ],
    [
      "batch member",
      {
        ...batchCreateBody(),
        approvals: [
          { subject_ref: "operator-1", approval_id: "apr_1" },
          {
            subject_ref: "operator-2",
            approval_id: "apr_2",
            approval_url: "https://witness.example.test/secret-link-batch",
          },
        ],
      },
      "https://witness.example.test/secret-link-batch",
    ],
  ])(
    "rejects approval_url in %s without leaking the link",
    async (_name, responseBody, secretLink) => {
      const stdoutSpy = vi
        .spyOn(process.stdout, "write")
        .mockImplementation(() => true);
      const stderrSpy = vi
        .spyOn(process.stderr, "write")
        .mockImplementation(() => true);
      const api = await startFakeWitnessApi({
        routes: {
          "POST /v1/approvals": {
            kind: "json",
            status: 201,
            body: responseBody,
          },
        },
      });
      const { mcp, close } = await harnessFor(api);
      try {
        const input = {
          ...validInput(),
          subject_refs: ["operator-1", "operator-2"],
        };
        delete (input as { subject_ref?: unknown }).subject_ref;
        const outcome = await mcp.callTool(
          "request_human_approval",
          _name === "batch member" ? input : validInput(),
        );

        expect(outcome.result?.isError).toBe(true);
        expect(outcome.result?.structuredContent).toEqual({
          code: "UNEXPECTED_APPROVAL_URL",
          title: "Witness platform returned an approval URL.",
        });
        const serialized = serializedOutcome(outcome);
        expect(serialized).not.toContain(secretLink);
        expect(serialized).not.toContain("approval_url");
        expect(outcome.result?.content?.[0]?.text).not.toContain(secretLink);
        for (const call of [...stdoutSpy.mock.calls, ...stderrSpy.mock.calls]) {
          expect(JSON.stringify(call)).not.toContain(secretLink);
        }
      } finally {
        await close();
        stdoutSpy.mockRestore();
        stderrSpy.mockRestore();
      }
    },
  );
});

describe("request_human_approval platform error projection", () => {
  it.each([
    [403, "ACTION_RESERVED", "Forbidden", undefined],
    [409, "SUBJECT_NOT_ENROLLED", "Conflict", undefined],
    [409, "EMAIL_DELIVERY_UNAVAILABLE", "Conflict", undefined],
    [400, "TTL_INVALID", "Bad Request", undefined],
    [429, "APPROVAL_EMAIL_RATE_LIMIT", "Too Many Requests", 17],
  ] as const)(
    "projects %i %s as code and title only",
    async (status, code, title, retryAfter) => {
      const api = await startFakeWitnessApi({
        routes: {
          "POST /v1/approvals": fakeProblemBehavior(
            status,
            code,
            title,
            retryAfter,
          ),
        },
      });
      const { mcp, close } = await harnessFor(api);
      try {
        const outcome = await mcp.callTool(
          "request_human_approval",
          validInput(),
        );

        expect(outcome.result?.isError).toBe(true);
        const expected: Record<string, unknown> = { code, title };
        if (retryAfter !== undefined) {
          expected.retry_after_seconds = retryAfter;
        }
        expect(outcome.result?.structuredContent).toEqual(expected);
        const serialized = serializedOutcome(outcome);
        expect(serialized).not.toContain("detail");
        expect(serialized).not.toContain("instance");
        expect(serialized).not.toContain("request_id");
      } finally {
        await close();
      }
    },
  );
});

describe("request_human_approval non-disclosure", () => {
  it("never echoes display_text, context, subjects or the canary key", async () => {
    const api = await startFakeWitnessApi({
      routes: {
        "POST /v1/approvals": {
          kind: "json",
          status: 201,
          body: singleCreateBody(),
        },
      },
    });
    const stdoutSpy = vi
      .spyOn(process.stdout, "write")
      .mockImplementation(() => true);
    const stderrSpy = vi
      .spyOn(process.stderr, "write")
      .mockImplementation(() => true);
    const { mcp, close } = await harnessFor(api);
    try {
      const outcome = await mcp.callTool(
        "request_human_approval",
        validInput(),
      );
      const serialized = serializedOutcome(outcome);

      expect(serialized).not.toContain("Authorize the transfer shown");
      expect(serialized).not.toContain("EUR");
      expect(serialized).not.toContain("operator-1");
      expect(serialized).not.toContain(CANARY_KEY);
      for (const call of [...stdoutSpy.mock.calls, ...stderrSpy.mock.calls]) {
        expect(JSON.stringify(call)).not.toContain(CANARY_KEY);
      }
    } finally {
      await close();
      stdoutSpy.mockRestore();
      stderrSpy.mockRestore();
    }
  });
});

describe("MCP server identity", () => {
  it("reports the package name and version at initialization", async () => {
    const api = await startFakeWitnessApi();
    const { mcp, close } = await harnessFor(api);
    try {
      expect(mcp.serverInfo).toEqual({
        name: MCP_SERVER_NAME,
        version: MCP_SERVER_VERSION,
      });
    } finally {
      await close();
    }
  });
});

describe("canonical context pre-check", () => {
  it("accepts nested arrays and objects within the size limit", async () => {
    const api = await startFakeWitnessApi({
      routes: {
        "POST /v1/approvals": {
          kind: "json",
          status: 201,
          body: singleCreateBody(),
        },
      },
    });
    const { mcp, close } = await harnessFor(api);
    try {
      const outcome = await mcp.callTool("request_human_approval", {
        ...validInput(),
        context: {
          nested: [{ b: 2, a: [1, 2, 3] }, { c: null }],
          flag: true,
        },
      });

      expect(outcome.result?.isError).toBeUndefined();
      expect(outcome.result?.structuredContent).toMatchObject({
        kind: "approval",
      });
    } finally {
      await close();
    }
  });
});

describe("requestHumanApprovalInputSchema", () => {
  const valid = {
    action: "payments.transfer",
    display_text: "Text",
    context: {},
    subject_ref: "operator-1",
  };

  it.each([
    ["uppercase action", { action: "Payments.transfer" }],
    ["single segment action", { action: "payments" }],
    ["empty display text", { display_text: "" }],
    ["single batch subject", { subject_refs: ["operator-1"] }],
    ["duplicate batch subjects", { subject_refs: ["a", "a"] }],
    ["ttl below minimum", { ttl_seconds: 59 }],
    ["ttl above maximum", { ttl_seconds: 3601 }],
    ["invalid request key", { request_key: "with space" }],
    ["unknown property", { approval_url: "https://example.invalid" }],
  ])("rejects %s", (_name, change) => {
    expect(
      requestHumanApprovalInputSchema.safeParse({ ...valid, ...change })
        .success,
    ).toBe(false);
  });

  it("accepts both-or-neither subject fields at schema level", () => {
    expect(
      requestHumanApprovalInputSchema.safeParse({
        ...valid,
        subject_refs: ["operator-1", "operator-2"],
      }).success,
    ).toBe(true);
    const withoutSubject = { ...valid };
    delete (withoutSubject as { subject_ref?: string }).subject_ref;
    expect(
      requestHumanApprovalInputSchema.safeParse(withoutSubject).success,
    ).toBe(true);
  });
});
