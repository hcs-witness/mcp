import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { describe, expect, it } from "vitest";

import { StdioClientProcess } from "./stdio-process.js";

const execFileAsync = promisify(execFile);
const REPO_ROOT = join(import.meta.dirname, "..");

describe("packed and installed tarball", () => {
  it("installs the tarball outside the repository and serves initialize and tools/list", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "hcs-mcp-pack-"));
    try {
      await execFileAsync("npm", ["pack", "--pack-destination", workspace], {
        cwd: REPO_ROOT,
      });
      const { stdout: listOutput } = await execFileAsync("ls", [workspace]);
      const tarball = listOutput
        .split("\n")
        .find((name) => name.endsWith(".tgz"));
      expect(tarball).toBeDefined();

      const installDir = join(workspace, "install");
      await execFileAsync("mkdir", ["-p", installDir]);
      await writeFile(
        join(installDir, "package.json"),
        JSON.stringify({
          name: "pack-install-test",
          version: "0.0.0",
          private: true,
        }),
      );
      await execFileAsync(
        "npm",
        ["install", "--omit=dev", join(workspace, tarball as string)],
        { cwd: installDir, timeout: 120_000 },
      );

      const installedBin = join(
        installDir,
        "node_modules",
        "@hcs-witness",
        "mcp",
        "bin",
        "hcs-witness-mcp.mjs",
      );
      const client = new StdioClientProcess(installedBin, {
        WITNESS_API_KEY: `gg_live_c4n4ry12_${"K".repeat(43)}`,
        WITNESS_BASE_URL: "https://witness.example.test",
        WITNESS_ALLOWED_SUBJECTS: '["operator-pack"]',
      });
      try {
        const initialize = await client.request(1, "initialize", {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "pack-test", version: "0.0.0" },
        });
        expect(initialize.error).toBeUndefined();

        client.send({ jsonrpc: "2.0", method: "notifications/initialized" });
        const toolsList = await client.request(2, "tools/list");
        const tools = (toolsList.result as { tools: { name: string }[] }).tools;
        expect(tools.map((tool) => tool.name).sort()).toEqual([
          "request_human_approval",
          "wait_for_approval_decision",
        ]);

        client.endStdin();
        expect(await client.waitExit()).toBe(0);
      } finally {
        await client.dispose();
      }
    } finally {
      await rm(workspace, { recursive: true, force: true });
    }
  }, 180_000);
});
