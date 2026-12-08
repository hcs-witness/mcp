import {
  InMemoryTransport,
  LATEST_PROTOCOL_VERSION,
  type McpServer,
} from "@modelcontextprotocol/server";

interface JsonRpcSuccess {
  readonly jsonrpc: "2.0";
  readonly id: number;
  readonly result?: unknown;
  readonly error?: {
    readonly code: number;
    readonly message: string;
    readonly data?: unknown;
  };
}

export interface ToolCallOutcome {
  readonly result?:
    | {
        readonly content?: readonly {
          readonly type: string;
          readonly text?: string;
        }[];
        readonly structuredContent?: unknown;
        readonly isError?: boolean;
      }
    | undefined;
  readonly error?:
    | {
        readonly code: number;
        readonly message: string;
        readonly data?: unknown;
      }
    | undefined;
}

export class McpTestClient {
  private readonly transport: InMemoryTransport;
  private readonly pending = new Map<
    number,
    (message: JsonRpcSuccess) => void
  >();
  private nextId = 1;
  private readonly server: McpServer;
  public serverInfo: unknown;

  private constructor(server: McpServer, transport: InMemoryTransport) {
    this.server = server;
    this.transport = transport;
    this.transport.onmessage = (message) => {
      const response = message as JsonRpcSuccess;
      if (typeof response.id === "number") {
        this.pending.get(response.id)?.(response);
        this.pending.delete(response.id);
      }
    };
  }

  static async connect(server: McpServer): Promise<McpTestClient> {
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new McpTestClient(server, clientTransport);
    await clientTransport.start();
    const initialize = await client.request("initialize", {
      protocolVersion: LATEST_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "mcp-test-client", version: "0.0.0" },
    });
    if (initialize.error !== undefined) {
      throw new Error(`initialize failed: ${initialize.error.message}`);
    }
    client.serverInfo = (
      initialize.result as { readonly serverInfo?: unknown } | undefined
    )?.serverInfo;
    await clientTransport.send({
      jsonrpc: "2.0",
      method: "notifications/initialized",
    });
    return client;
  }

  private request(
    method: string,
    params: Record<string, unknown>,
  ): Promise<{
    result?: unknown;
    error?: { code: number; message: string } | undefined;
  }> {
    const id = this.nextId;
    this.nextId += 1;
    return new Promise((resolve) => {
      this.pending.set(id, (message) => {
        const outcome: {
          result?: unknown;
          error?: { code: number; message: string } | undefined;
        } = {};
        if (message.error !== undefined) {
          outcome.error = message.error;
        } else {
          outcome.result = message.result;
        }
        resolve(outcome);
      });
      void this.transport.send({
        jsonrpc: "2.0",
        id,
        method,
        params,
      });
    });
  }

  async listTools(): Promise<unknown> {
    const response = await this.request("tools/list", {});
    if (response.error !== undefined) {
      throw new Error(`tools/list failed: ${response.error.message}`);
    }
    return response.result;
  }

  async callTool(name: string, args: unknown): Promise<ToolCallOutcome> {
    const response = await this.request("tools/call", {
      name,
      arguments: args,
    });
    if (response.error !== undefined) {
      return { error: response.error };
    }
    return {
      result: response.result as NonNullable<ToolCallOutcome["result"]>,
    };
  }

  async close(): Promise<void> {
    await this.transport.close();
    await this.server.close();
  }
}
