import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { startFakeWitnessApi } from "./fake-witness-api.js";
import { StdioClientProcess, type JsonRpcMessage } from "./stdio-process.js";

const CANARY_KEY = `gg_live_c4n4ry12_${"K".repeat(43)}`;
const BIN_PATH = join(import.meta.dirname, "..", "bin", "hcs-witness-mcp.mjs");

function witnessEnv(baseUrl: string): NodeJS.ProcessEnv {
  return {
    WITNESS_API_KEY: CANARY_KEY,
    WITNESS_BASE_URL: baseUrl,
    WITNESS_ALLOWED_SUBJECTS: JSON.stringify(["operator-e2e"]),
    WITNESS_ALLOW_INSECURE_LOCALHOST: "true",
  };
}

const processes: StdioClientProcess[] = [];

afterEach(async () => {
  while (processes.length > 0) {
    await processes.pop()?.dispose();
  }
});

function track(client: StdioClientProcess): StdioClientProcess {
  processes.push(client);
  return client;
}

describe("stdio end to end", () => {
  it("serves the full approval flow over stdio and exits cleanly", async () => {
    const api = await startFakeWitnessApi({
      routes: {
        "POST /v1/approvals": {
          kind: "json",
          status: 201,
          body: {
            approval_id: "apr_e2e",
            status: "pending",
            expires_at: "2026-12-08T01:00:00.000Z",
            delivery: "email",
            level: "standard",
          },
        },
        "GET /v1/approvals/apr_e2e": {
          kind: "sequence",
          steps: [
            {
              kind: "json",
              status: 200,
              body: {
                approval_id: "apr_e2e",
                action: "payments.transfer",
                status: "pending",
                expires_at: "2026-12-08T01:00:00.000Z",
              },
            },
            {
              kind: "json",
              status: 200,
              body: {
                approval_id: "apr_e2e",
                action: "payments.transfer",
                status: "approved",
                proof_id: "prf_e2e",
                expires_at: "2026-12-08T01:00:00.000Z",
              },
            },
          ],
        },
      },
    });
    const client = track(new StdioClientProcess(BIN_PATH, witnessEnv(api.url)));
    try {
      const initialize = await client.request(1, "initialize", {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "e2e-client", version: "0.0.0" },
      });
      expect(initialize.error).toBeUndefined();
      const initResult = initialize.result as {
        serverInfo?: { name?: string; version?: string };
      };
      expect(initResult.serverInfo?.name).toBe("@hcs-witness/mcp");

      client.send({ jsonrpc: "2.0", method: "notifications/initialized" });

      const toolsList = await client.request(2, "tools/list");
      const tools = (
        toolsList.result as {
          tools: {
            name: string;
            description?: string;
            inputSchema?: { properties?: Record<string, unknown> };
          }[];
        }
      ).tools;
      expect(tools.map((tool) => tool.name).sort()).toEqual([
        "request_human_approval",
        "wait_for_approval_decision",
      ]);
      for (const tool of tools) {
        expect(tool.description?.length ?? 0).toBeGreaterThan(20);
        expect(tool.inputSchema?.properties).toBeDefined();
      }

      const create = await client.request(3, "tools/call", {
        name: "request_human_approval",
        arguments: {
          action: "payments.transfer",
          display_text: "Authorize the transfer shown to the human",
          context: { amount: 10 },
          subject_ref: "operator-e2e",
        },
      });
      const createResult = create.result as {
        structuredContent?: Record<string, unknown>;
      };
      expect(createResult.structuredContent).toMatchObject({
        kind: "approval",
        approval_id: "apr_e2e",
        status: "pending",
      });

      const wait = await client.request(4, "tools/call", {
        name: "wait_for_approval_decision",
        arguments: { approval_id: "apr_e2e", max_wait_seconds: 10 },
      });
      const waitResult = wait.result as {
        structuredContent?: Record<string, unknown>;
      };
      expect(waitResult.structuredContent).toMatchObject({
        kind: "approval",
        approval_id: "apr_e2e",
        status: "approved",
        proof_id: "prf_e2e",
      });

      for (const line of client.stdoutLines) {
        const parsed = JSON.parse(line) as JsonRpcMessage;
        expect(parsed.jsonrpc).toBe("2.0");
        expect(
          typeof parsed.id === "number" || typeof parsed.method === "string",
        ).toBe(true);
      }
      expect(client.stdoutLines.join("\n")).not.toContain(CANARY_KEY);
      expect(client.stderr()).not.toContain(CANARY_KEY);

      client.endStdin();
      expect(await client.waitExit()).toBe(0);
    } finally {
      await api.close();
    }
  }, 30_000);

  it.each(["SIGINT", "SIGTERM"] as const)(
    "exits with code 0 on %s",
    async (signal) => {
      const api = await startFakeWitnessApi();
      const client = track(
        new StdioClientProcess(BIN_PATH, witnessEnv(api.url)),
      );
      try {
        await client.request(1, "initialize", {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "e2e-client", version: "0.0.0" },
        });

        client.signal(signal);
        expect(await client.waitExit()).toBe(0);
      } finally {
        await api.close();
      }
    },
    20_000,
  );

  it("exits with code 1 and a stderr message on invalid configuration", async () => {
    const client = track(
      new StdioClientProcess(BIN_PATH, {
        WITNESS_BASE_URL: "https://witness.example.test",
        WITNESS_ALLOWED_SUBJECTS: '["operator-e2e"]',
      }),
    );
    expect(await client.waitExit()).toBe(1);
    expect(client.stderr()).toContain("WITNESS_API_KEY");
    expect(client.stderr()).not.toContain(CANARY_KEY);
    expect(client.stdoutLines).toHaveLength(0);
  });
});
