# @hcs-witness/mcp

MCP server for requesting and tracking human approvals in HCS Witness.

**Status: in development, not yet published.** There is no installation
command from npm at this time.

## What this server does

This server lets an AI agent (Claude Desktop, Claude Code, VS Code, or any
MCP client) ask HCS Witness for a human approval and then wait for the
decision, over a stdio connection. It exposes exactly two tools:

- `request_human_approval`: sends an approval request to a human, always
  with email delivery;
- `wait_for_approval_decision`: reads the state of a request, or waits for
  its decision for a bounded time.

The model: the human decides alone, on their own device, from the link
received by email. When the decision is approved, the system that executes
the action must verify the proof designated by `proof_id` with
`@hcs-witness/verify` (`verifyBeforeExecute`) before acting. That
verification happens outside this server, in the executing system.

## What this server never does

- It never approves or denies anything itself. Only the human decides.
- It never receives, returns, or logs the approval link.
- It never reads or verifies a proof.
- It never executes the action being approved.
- It never persists any approval data locally.

## Configuration

Configuration comes exclusively from environment variables; invalid or
missing configuration refuses startup with a message on stderr. The key is
never written to stdout, stderr, or any tool result.

| Variable                           | Required       | Rule                                                                                        |
| ---------------------------------- | -------------- | ------------------------------------------------------------------------------------------- |
| `WITNESS_API_KEY`                  | yes            | API key in the exact format `gg_live_<prefix8>_<secret43>`                                  |
| `WITNESS_BASE_URL`                 | yes            | `https:` only, origin only (no path, query, fragment, or credentials), no default           |
| `WITNESS_ALLOWED_SUBJECTS`         | yes            | non-empty JSON array of unique strings, 1 to 256 characters each                            |
| `WITNESS_ALLOW_INSECURE_LOCALHOST` | no, tests only | exact value `true` only; allows `http:` exclusively towards localhost, 127.0.0.1, and [::1] |

Use a dedicated API key with only the `approvals:write` and
`approvals:track` scopes. `WITNESS_ALLOWED_SUBJECTS` is the list of subject
references the server may address; any subject outside the list is refused
before any network call, and an absent or invalid list refuses startup.

## Client configuration

The API key belongs in the `env` block of the configuration, never in a
command line argument. The formats below follow the public documentation of
each client (sources cited at the end of this section), read on 2026-12-08.
Adjust the command to the actual installation path of the server.

### Claude Desktop

Edit `claude_desktop_config.json` (macOS: `~/Library/Application
Support/Claude/claude_desktop_config.json`, Windows:
`%APPDATA%\Claude\claude_desktop_config.json`, Linux:
`~/.config/Claude/claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "hcs-witness": {
      "command": "hcs-witness-mcp",
      "env": {
        "WITNESS_API_KEY": "gg_live_xxxxxxxx_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
        "WITNESS_BASE_URL": "https://witness.example.com",
        "WITNESS_ALLOWED_SUBJECTS": "[\"operator-ref\"]"
      }
    }
  }
}
```

Restart Claude Desktop after saving.

### Claude Code

```bash
claude mcp add --transport stdio \
  --env WITNESS_API_KEY=gg_live_xxxxxxxx_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx \
  --env WITNESS_BASE_URL=https://witness.example.com \
  --env 'WITNESS_ALLOWED_SUBJECTS=["operator-ref"]' \
  hcs-witness -- hcs-witness-mcp
```

The `--` separator passes everything after it to the server untouched.
Place at least one option between `--env` and the server name.

### VS Code

Workspace-root `.mcp.json` with a top-level `mcpServers` object:

```json
{
  "mcpServers": {
    "hcs-witness": {
      "type": "stdio",
      "command": "hcs-witness-mcp",
      "env": {
        "WITNESS_API_KEY": "gg_live_xxxxxxxx_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
        "WITNESS_BASE_URL": "https://witness.example.com",
        "WITNESS_ALLOWED_SUBJECTS": "[\"operator-ref\"]"
      }
    }
  }
}
```

### Sources

- Claude Desktop: <https://modelcontextprotocol.io/quickstart/user>, read
  on 2026-12-08;
- Claude Code: <https://code.claude.com/docs/en/mcp>, read on 2026-12-08;
- VS Code:
  <https://code.visualstudio.com/docs/copilot/customization/mcp-servers>,
  read on 2026-12-08.

## Proxy

Node.js can use `HTTP_PROXY`, `HTTPS_PROXY`, and `NO_PROXY` for `fetch`
when the user explicitly sets `NODE_USE_ENV_PROXY=1`. This server does not
enable any implicit proxy. For a corporate proxy with TLS inspection, point
`NODE_EXTRA_CA_CERTS` at the corporate certificate authority. Never set
`NODE_TLS_REJECT_UNAUTHORIZED=0`.

## Behavior reference

- stdout carries only JSON-RPC protocol messages; any diagnostic output
  goes to stderr.
- Each platform request has a total timeout of 10 seconds, with no silent
  retry. A 429 or 503 answer stops waiting immediately and is returned
  with its delay.
- `wait_for_approval_decision` accepts `max_wait_seconds` from 0 to 120
  (default 30). At the deadline it returns `pending` or `deciding` without
  error and can be called again. `0` performs a single immediate read.
- The server stops cleanly on SIGINT, SIGTERM, and stdin close; pending
  requests are cancelled and no timer survives.

## License

Apache-2.0. See [LICENSE](LICENSE).
