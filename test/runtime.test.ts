import { McpServer } from "@modelcontextprotocol/server";
import { describe, expect, it } from "vitest";

import { loadConfig } from "../src/config.js";
import { createWitnessRuntime } from "../src/runtime.js";

const TEST_KEY = `gg_live_c4n4ry12_${"K".repeat(43)}`;

describe("createWitnessRuntime", () => {
  it("injects the validated configuration into the Witness client composition", () => {
    const config = loadConfig({
      WITNESS_API_KEY: TEST_KEY,
      WITNESS_BASE_URL: "https://witness.example.test",
      WITNESS_ALLOWED_SUBJECTS: '["operator-1"]',
    });

    const runtime = createWitnessRuntime(config);

    expect(runtime.server).toBeInstanceOf(McpServer);
    expect(typeof runtime.witnessClient.createApproval).toBe("function");
    expect(typeof runtime.witnessClient.getApproval).toBe("function");
    expect(typeof runtime.witnessClient.getBatch).toBe("function");
    expect(
      runtime.server.toolInputSchemaJson("request_human_approval"),
    ).toBeDefined();
    expect(
      runtime.server.toolInputSchemaJson("wait_for_approval_decision"),
    ).toBeUndefined();
  });
});
