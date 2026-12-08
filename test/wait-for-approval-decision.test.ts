import { describe, expect, it, vi } from "vitest";

import { loadConfig } from "../src/config.js";
import { createWitnessMcpServer } from "../src/mcp.js";
import type { PollTiming } from "../src/polling.js";
import {
  waitForApprovalDecisionInputSchema,
  waitForApprovalDecisionOutputSchema,
} from "../src/tools/wait-for-approval-decision.js";
import { createWitnessClient } from "../src/witness-client.js";
import { FakeClock, driveUntilSettled, flushEventLoop } from "./fake-clock.js";
import {
  fakeProblemBehavior,
  startFakeWitnessApi,
  type FakeWitnessApi,
} from "./fake-witness-api.js";
import { McpTestClient, type ToolCallOutcome } from "./mcp-harness.js";

const CANARY_KEY = `gg_live_c4n4ry12_${"K".repeat(43)}`;

function approvalStatusBody(
  status: string,
  extras: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    approval_id: "apr_123",
    action: "payments.transfer",
    status,
    expires_at: "2026-12-08T01:00:00.000Z",
    delivery: {
      channel: "email",
      status: "sent",
      updated_at: "2026-12-08T00:00:00.000Z",
    },
    ...extras,
  };
}

function batchStatusBody(
  status: string,
  extras: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    batch_id: "bat_123",
    action: "payments.transfer",
    status,
    required_count: 2,
    approvals_obtained: 1,
    expires_at: "2026-12-08T01:00:00.000Z",
    ...extras,
  };
}

async function harnessFor(
  api: FakeWitnessApi,
  timing?: PollTiming,
): Promise<{ mcp: McpTestClient; close: () => Promise<void> }> {
  const config = loadConfig({
    WITNESS_API_KEY: CANARY_KEY,
    WITNESS_BASE_URL: api.url,
    WITNESS_ALLOWED_SUBJECTS: JSON.stringify(["operator-1"]),
    WITNESS_ALLOW_INSECURE_LOCALHOST: "true",
  });
  const witnessClient = createWitnessClient(config);
  const server = createWitnessMcpServer({
    witnessClient,
    allowedSubjects: config.allowedSubjects,
    ...(timing === undefined ? {} : { timing }),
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

describe("wait_for_approval_decision status rendering", () => {
  it.each(["pending", "deciding", "approved", "denied", "failed", "expired"])(
    "renders a single approval with status %s",
    async (status) => {
      const api = await startFakeWitnessApi({
        routes: {
          "GET /v1/approvals/apr_123": {
            kind: "json",
            status: 200,
            body: approvalStatusBody(status),
          },
        },
      });
      const { mcp, close } = await harnessFor(api);
      try {
        const outcome = await mcp.callTool("wait_for_approval_decision", {
          approval_id: "apr_123",
          max_wait_seconds: 0,
        });

        expect(outcome.error).toBeUndefined();
        expect(outcome.result?.isError).toBeUndefined();
        expect(outcome.result?.structuredContent).toEqual({
          kind: "approval",
          approval_id: "apr_123",
          status,
          expires_at: "2026-12-08T01:00:00.000Z",
          waited_seconds: 0,
        });
        expect(
          waitForApprovalDecisionOutputSchema.safeParse(
            outcome.result?.structuredContent,
          ).success,
        ).toBe(true);
        expect(api.requests).toHaveLength(1);
      } finally {
        await close();
      }
    },
  );

  it.each(["pending", "deciding", "approved", "denied", "failed", "expired"])(
    "renders a batch with status %s",
    async (status) => {
      const api = await startFakeWitnessApi({
        routes: {
          "GET /v1/batches/bat_123": {
            kind: "json",
            status: 200,
            body: batchStatusBody(status),
          },
        },
      });
      const { mcp, close } = await harnessFor(api);
      try {
        const outcome = await mcp.callTool("wait_for_approval_decision", {
          batch_id: "bat_123",
          max_wait_seconds: 0,
        });

        expect(outcome.result?.structuredContent).toEqual({
          kind: "batch",
          batch_id: "bat_123",
          status,
          required_count: 2,
          approvals_obtained: 1,
          expires_at: "2026-12-08T01:00:00.000Z",
          waited_seconds: 0,
        });
      } finally {
        await close();
      }
    },
  );

  it("includes proof_id only when the platform provides it", async () => {
    const api = await startFakeWitnessApi({
      routes: {
        "GET /v1/approvals/apr_123": {
          kind: "json",
          status: 200,
          body: approvalStatusBody("approved", { proof_id: "prf_1" }),
        },
      },
    });
    const { mcp, close } = await harnessFor(api);
    try {
      const outcome = await mcp.callTool("wait_for_approval_decision", {
        approval_id: "apr_123",
        max_wait_seconds: 0,
      });

      expect(outcome.result?.structuredContent).toMatchObject({
        proof_id: "prf_1",
      });
    } finally {
      await close();
    }
  });

  it("includes envelope_proof_id only when the platform provides it", async () => {
    const api = await startFakeWitnessApi({
      routes: {
        "GET /v1/batches/bat_123": {
          kind: "json",
          status: 200,
          body: batchStatusBody("approved", { envelope_proof_id: "prf_env" }),
        },
      },
    });
    const { mcp, close } = await harnessFor(api);
    try {
      const outcome = await mcp.callTool("wait_for_approval_decision", {
        batch_id: "bat_123",
        max_wait_seconds: 0,
      });

      expect(outcome.result?.structuredContent).toMatchObject({
        envelope_proof_id: "prf_env",
      });
    } finally {
      await close();
    }
  });
});

describe("wait_for_approval_decision bounded waiting", () => {
  it("returns pending without error at the deadline with the exact request count", async () => {
    const api = await startFakeWitnessApi({
      routes: {
        "GET /v1/approvals/apr_123": {
          kind: "json",
          status: 200,
          body: approvalStatusBody("pending"),
        },
      },
    });
    const clock = new FakeClock();
    const { mcp, close } = await harnessFor(api, clock.timing);
    try {
      const outcomePromise = mcp.callTool("wait_for_approval_decision", {
        approval_id: "apr_123",
        max_wait_seconds: 30,
      });
      await flushEventLoop();
      await driveUntilSettled(clock, outcomePromise);
      const outcome = await outcomePromise;

      expect(outcome.error).toBeUndefined();
      expect(outcome.result?.isError).toBeUndefined();
      expect(outcome.result?.structuredContent).toMatchObject({
        status: "pending",
        waited_seconds: 30,
      });
      expect(api.requests).toHaveLength(6);
      expect(clock.pendingSleepers).toBe(0);
    } finally {
      await close();
    }
  });

  it("keeps the total duration within max_wait plus one second on a slow platform", async () => {
    const api = await startFakeWitnessApi({
      routes: {
        "GET /v1/approvals/apr_123": {
          kind: "sequence",
          steps: [
            { kind: "json", status: 200, body: approvalStatusBody("pending") },
            { kind: "hang" },
          ],
        },
      },
    });
    const clock = new FakeClock();
    const { mcp, close } = await harnessFor(api, clock.timing);
    try {
      let settleTime = -1;
      const outcomePromise = mcp.callTool("wait_for_approval_decision", {
        approval_id: "apr_123",
        max_wait_seconds: 5,
      });
      void outcomePromise.then(() => {
        settleTime = clock.now();
      });
      await flushEventLoop();
      await driveUntilSettled(clock, outcomePromise);
      const outcome = await outcomePromise;

      expect(outcome.result?.isError).toBeUndefined();
      expect(outcome.result?.structuredContent).toMatchObject({
        status: "pending",
        waited_seconds: 5,
      });
      expect(settleTime).toBeGreaterThanOrEqual(0);
      expect(settleTime).toBeLessThanOrEqual(6_000);
      expect(clock.pendingSleepers).toBe(0);
    } finally {
      await close();
    }
  });

  it("deciding is returned without error at the deadline", async () => {
    const api = await startFakeWitnessApi({
      routes: {
        "GET /v1/batches/bat_123": {
          kind: "json",
          status: 200,
          body: batchStatusBody("deciding"),
        },
      },
    });
    const clock = new FakeClock();
    const { mcp, close } = await harnessFor(api, clock.timing);
    try {
      const outcomePromise = mcp.callTool("wait_for_approval_decision", {
        batch_id: "bat_123",
        max_wait_seconds: 4,
      });
      await flushEventLoop();
      await driveUntilSettled(clock, outcomePromise);
      const outcome = await outcomePromise;

      expect(outcome.result?.isError).toBeUndefined();
      expect(outcome.result?.structuredContent).toMatchObject({
        status: "deciding",
      });
    } finally {
      await close();
    }
  });
});

describe("wait_for_approval_decision platform errors", () => {
  it.each([
    [429, 17],
    [503, 9],
  ] as const)(
    "stops after a single request on %i and returns the delay",
    async (status, retryAfter) => {
      const api = await startFakeWitnessApi({
        routes: {
          "GET /v1/approvals/apr_123": fakeProblemBehavior(
            status,
            status === 429 ? "RATE_LIMITED" : "PLATFORM_UNAVAILABLE",
            status === 429 ? "Too Many Requests" : "Service Unavailable",
            retryAfter,
          ),
        },
      });
      const clock = new FakeClock();
      const { mcp, close } = await harnessFor(api, clock.timing);
      try {
        const outcome = await mcp.callTool("wait_for_approval_decision", {
          approval_id: "apr_123",
          max_wait_seconds: 30,
        });

        expect(outcome.result?.isError).toBe(true);
        expect(outcome.result?.structuredContent).toMatchObject({
          retry_after_seconds: retryAfter,
        });
        expect(api.requests).toHaveLength(1);
        expect(clock.pendingSleepers).toBe(0);
      } finally {
        await close();
      }
    },
  );

  it("projects a 404 as APPROVAL_NOT_FOUND", async () => {
    const api = await startFakeWitnessApi({
      routes: {
        "GET /v1/approvals/apr_123": fakeProblemBehavior(
          404,
          "APPROVAL_NOT_FOUND",
          "Not Found",
        ),
      },
    });
    const { mcp, close } = await harnessFor(api);
    try {
      const outcome = await mcp.callTool("wait_for_approval_decision", {
        approval_id: "apr_123",
        max_wait_seconds: 0,
      });

      expect(outcome.result?.isError).toBe(true);
      expect(outcome.result?.structuredContent).toEqual({
        code: "APPROVAL_NOT_FOUND",
        title: "Not Found",
      });
    } finally {
      await close();
    }
  });

  it("projects a 404 as BATCH_NOT_FOUND", async () => {
    const api = await startFakeWitnessApi({
      routes: {
        "GET /v1/batches/bat_123": fakeProblemBehavior(
          404,
          "BATCH_NOT_FOUND",
          "Not Found",
        ),
      },
    });
    const { mcp, close } = await harnessFor(api);
    try {
      const outcome = await mcp.callTool("wait_for_approval_decision", {
        batch_id: "bat_123",
        max_wait_seconds: 0,
      });

      expect(outcome.result?.structuredContent).toEqual({
        code: "BATCH_NOT_FOUND",
        title: "Not Found",
      });
    } finally {
      await close();
    }
  });
});

describe("wait_for_approval_decision input validation", () => {
  it.each([
    ["both identifiers", { approval_id: "apr_1", batch_id: "bat_1" }],
    ["no identifier", {}],
  ])(
    "rejects an invalid identifier selection (%s) without any network call",
    async (_name, ids) => {
      const api = await startFakeWitnessApi();
      const { mcp, close } = await harnessFor(api);
      try {
        const outcome = await mcp.callTool("wait_for_approval_decision", {
          ...ids,
          max_wait_seconds: 0,
        });

        expect(outcome.result?.isError).toBe(true);
        expect(outcome.result?.structuredContent).toEqual({
          code: "INVALID_ID_SELECTION",
          title: "Invalid identifier selection.",
        });
        expect(api.requests).toHaveLength(0);
      } finally {
        await close();
      }
    },
  );

  it.each([
    ["negative", -1],
    ["above maximum", 121],
    ["fractional", 1.5],
  ])(
    "rejects max_wait_seconds %s without any network call",
    async (_name, maxWait) => {
      const api = await startFakeWitnessApi();
      const { mcp, close } = await harnessFor(api);
      try {
        const outcome = await mcp.callTool("wait_for_approval_decision", {
          approval_id: "apr_123",
          max_wait_seconds: maxWait,
        });

        const failed =
          outcome.error !== undefined || outcome.result?.isError === true;
        expect(failed).toBe(true);
        expect(api.requests).toHaveLength(0);
      } finally {
        await close();
      }
    },
  );

  it("applies the default of 30 seconds when max_wait_seconds is absent", () => {
    const parsed = waitForApprovalDecisionInputSchema.parse({
      approval_id: "apr_1",
    });
    expect(parsed.max_wait_seconds).toBe(30);
  });
});

describe("wait_for_approval_decision cancellation", () => {
  it("stops during a sleep without any surviving timer or probe", async () => {
    const api = await startFakeWitnessApi({
      routes: {
        "GET /v1/approvals/apr_123": {
          kind: "json",
          status: 200,
          body: approvalStatusBody("pending"),
        },
      },
    });
    const clock = new FakeClock();
    const { mcp, close } = await harnessFor(api, clock.timing);
    try {
      const call = mcp.startCallTool("wait_for_approval_decision", {
        approval_id: "apr_123",
        max_wait_seconds: 30,
      });
      await flushEventLoop();
      expect(api.requests.length).toBe(1);
      expect(clock.pendingSleepers).toBe(1);

      await mcp.cancelRequest(call.id);
      await flushEventLoop(12);

      // Le SDK ne répond plus à une requête annulée : la preuve d'arrêt
      // est dans les effets de bord, pas dans l'issue de l'appel.
      expect(clock.pendingSleepers).toBe(0);
      expect(api.requests.length).toBe(1);

      // Même en pilotant l'horloge très loin, la boucle est morte.
      clock.advance(120_000);
      await flushEventLoop(12);
      expect(api.requests.length).toBe(1);
      expect(clock.pendingSleepers).toBe(0);
    } finally {
      await close();
    }
  });

  it("stops during a probe without any survivor", async () => {
    const api = await startFakeWitnessApi({
      routes: {
        "GET /v1/approvals/apr_123": { kind: "hang" },
      },
    });
    const clock = new FakeClock();
    const { mcp, close } = await harnessFor(api, clock.timing);
    try {
      const call = mcp.startCallTool("wait_for_approval_decision", {
        approval_id: "apr_123",
        max_wait_seconds: 30,
      });
      await flushEventLoop();
      expect(api.requests.length).toBe(1);

      // La sonde en vol est adossée à un minuteur d'échéance visible.
      expect(clock.pendingSleepers).toBe(1);

      await mcp.cancelRequest(call.id);
      await flushEventLoop(12);

      expect(clock.pendingSleepers).toBe(0);
      expect(api.requests.length).toBe(1);

      clock.advance(120_000);
      await flushEventLoop(12);
      expect(api.requests.length).toBe(1);
      expect(clock.pendingSleepers).toBe(0);
    } finally {
      await close();
    }
  });
});

describe("wait_for_approval_decision progress notifications", () => {
  it("emits elapsed-over-total progress when a progressToken is provided", async () => {
    const api = await startFakeWitnessApi({
      routes: {
        "GET /v1/approvals/apr_123": {
          kind: "json",
          status: 200,
          body: approvalStatusBody("pending"),
        },
      },
    });
    const clock = new FakeClock();
    const { mcp, close } = await harnessFor(api, clock.timing);
    try {
      const outcomePromise = mcp.callTool(
        "wait_for_approval_decision",
        { approval_id: "apr_123", max_wait_seconds: 7 },
        { progressToken: "token-1" },
      );
      await flushEventLoop();
      await driveUntilSettled(clock, outcomePromise);
      await outcomePromise;

      const progress = mcp.notifications.filter(
        (notification) => notification.method === "notifications/progress",
      );
      expect(progress.length).toBeGreaterThan(0);
      for (const notification of progress) {
        const params = notification.params as Record<string, unknown>;
        expect(params.progressToken).toBe("token-1");
        expect(typeof params.progress).toBe("number");
        expect(params.total).toBe(7);
        expect(Object.keys(params).sort()).toEqual([
          "progress",
          "progressToken",
          "total",
        ]);
      }
    } finally {
      await close();
    }
  });

  it("survives interrupted progress notification sends", async () => {
    const api = await startFakeWitnessApi({
      routes: {
        "GET /v1/approvals/apr_123": {
          kind: "json",
          status: 200,
          body: approvalStatusBody("pending"),
        },
      },
    });
    const clock = new FakeClock();
    const config = loadConfig({
      WITNESS_API_KEY: CANARY_KEY,
      WITNESS_BASE_URL: api.url,
      WITNESS_ALLOWED_SUBJECTS: JSON.stringify(["operator-1"]),
      WITNESS_ALLOW_INSECURE_LOCALHOST: "true",
    });
    const server = createWitnessMcpServer({
      witnessClient: createWitnessClient(config),
      allowedSubjects: config.allowedSubjects,
      timing: clock.timing,
    });
    const mcp = await McpTestClient.connect(server, {
      failServerSend: (message) => message.method === "notifications/progress",
    });
    try {
      const outcomePromise = mcp.callTool(
        "wait_for_approval_decision",
        { approval_id: "apr_123", max_wait_seconds: 4 },
        { progressToken: "token-1" },
      );
      await flushEventLoop();
      await driveUntilSettled(clock, outcomePromise);
      const outcome = await outcomePromise;

      // Les notifications de progression sont interrompues, mais l'attente
      // va jusqu'au bout et plusieurs sondes partent.
      expect(outcome.result?.isError).toBeUndefined();
      expect(outcome.result?.structuredContent).toMatchObject({
        status: "pending",
        waited_seconds: 4,
      });
      expect(api.requests.length).toBeGreaterThan(1);
    } finally {
      await mcp.close();
      await api.close();
    }
  });

  it("emits no progress notification without a progressToken", async () => {
    const api = await startFakeWitnessApi({
      routes: {
        "GET /v1/approvals/apr_123": {
          kind: "json",
          status: 200,
          body: approvalStatusBody("approved"),
        },
      },
    });
    const { mcp, close } = await harnessFor(api);
    try {
      await mcp.callTool("wait_for_approval_decision", {
        approval_id: "apr_123",
        max_wait_seconds: 0,
      });

      expect(
        mcp.notifications.filter(
          (notification) => notification.method === "notifications/progress",
        ),
      ).toHaveLength(0);
    } finally {
      await close();
    }
  });
});

describe("wait_for_approval_decision non-disclosure", () => {
  it("never echoes action, delivery details or the canary key", async () => {
    const api = await startFakeWitnessApi({
      routes: {
        "GET /v1/approvals/apr_123": {
          kind: "json",
          status: 200,
          body: approvalStatusBody("approved", { proof_id: "prf_1" }),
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
      const outcome = await mcp.callTool("wait_for_approval_decision", {
        approval_id: "apr_123",
        max_wait_seconds: 0,
      });
      const serialized = serializedOutcome(outcome);

      expect(serialized).not.toContain("payments.transfer");
      expect(serialized).not.toContain("delivery");
      expect(serialized).not.toContain("updated_at");
      expect(serialized).not.toContain(CANARY_KEY);
      expect(serialized).not.toContain("approval_url");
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

describe("two-tool surface", () => {
  it("lists exactly request_human_approval and wait_for_approval_decision", async () => {
    const api = await startFakeWitnessApi();
    const { mcp, close } = await harnessFor(api);
    try {
      const listed = (await mcp.listTools()) as {
        tools: readonly {
          name: string;
          description?: string;
          inputSchema?: {
            properties?: Record<string, { description?: string }>;
          };
        }[];
      };

      expect(listed.tools.map((tool) => tool.name).sort()).toEqual([
        "request_human_approval",
        "wait_for_approval_decision",
      ]);
    } finally {
      await close();
    }
  });

  it("documents exactly-one-of on subject and identifier fields", async () => {
    const api = await startFakeWitnessApi();
    const { mcp, close } = await harnessFor(api);
    try {
      const listed = (await mcp.listTools()) as {
        tools: readonly {
          name: string;
          inputSchema?: {
            properties?: Record<string, { description?: string }>;
          };
        }[];
      };

      const request = listed.tools.find(
        (tool) => tool.name === "request_human_approval",
      );
      const wait = listed.tools.find(
        (tool) => tool.name === "wait_for_approval_decision",
      );
      for (const field of ["subject_ref", "subject_refs"]) {
        expect(
          request?.inputSchema?.properties?.[field]?.description,
        ).toContain("exactly one of");
      }
      for (const field of ["approval_id", "batch_id"]) {
        expect(wait?.inputSchema?.properties?.[field]?.description).toContain(
          "exactly one of",
        );
      }
    } finally {
      await close();
    }
  });

  it("describes the wait tool soberly and exactly", async () => {
    const api = await startFakeWitnessApi();
    const { mcp, close } = await harnessFor(api);
    try {
      const listed = (await mcp.listTools()) as {
        tools: readonly { name: string; description?: string }[];
      };
      const wait = listed.tools.find(
        (tool) => tool.name === "wait_for_approval_decision",
      );

      expect(wait?.description).toContain("bounded time");
      expect(wait?.description).toContain("returns pending without error");
      expect(wait?.description).toContain("a human approved");
      expect(wait?.description).toContain("proof_id");
      expect(wait?.description).toContain("never returns the proof");
      expect(wait?.description).not.toContain("inviolable");
    } finally {
      await close();
    }
  });
});
