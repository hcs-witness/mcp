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
  public readonly notifications: {
    readonly method: string;
    readonly params?: unknown;
  }[] = [];

  private constructor(server: McpServer, transport: InMemoryTransport) {
    this.server = server;
    this.transport = transport;
    this.transport.onmessage = (message) => {
      const response = message as JsonRpcSuccess;
      if (typeof response.id === "number") {
        this.pending.get(response.id)?.(response);
        this.pending.delete(response.id);
        return;
      }
      const notification = message as {
        readonly method?: string;
        readonly params?: unknown;
      };
      if (typeof notification.method === "string") {
        this.notifications.push({
          method: notification.method,
          ...(notification.params === undefined
            ? {}
            : { params: notification.params }),
        });
      }
    };
  }

  static async connect(
    server: McpServer,
    options: {
      readonly failServerSend?: (message: {
        readonly method?: string;
      }) => boolean;
    } = {},
  ): Promise<McpTestClient> {
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    if (options.failServerSend !== undefined) {
      const failServerSend = options.failServerSend;
      const originalSend = serverTransport.send.bind(serverTransport);
      serverTransport.send = ((
        message: { readonly method?: string },
        sendOptions?: unknown,
      ) => {
        if (failServerSend(message)) {
          return Promise.reject(new Error("interrupted notification send"));
        }
        return originalSend(
          message as Parameters<typeof originalSend>[0],
          sendOptions as Parameters<typeof originalSend>[1],
        );
      }) as typeof serverTransport.send;
    }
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

  startCallTool(
    name: string,
    args: unknown,
    meta?: Record<string, unknown>,
  ): { readonly id: number; readonly outcome: Promise<ToolCallOutcome> } {
    const id = this.nextId;
    const params: Record<string, unknown> = {
      name,
      arguments: args,
      ...(meta === undefined ? {} : { _meta: meta }),
    };
    const outcome = this.request("tools/call", params).then((response) => {
      if (response.error !== undefined) {
        return { error: response.error };
      }
      return {
        result: response.result as NonNullable<ToolCallOutcome["result"]>,
      };
    });
    return { id, outcome };
  }

  async callTool(
    name: string,
    args: unknown,
    meta?: Record<string, unknown>,
  ): Promise<ToolCallOutcome> {
    return this.startCallTool(name, args, meta).outcome;
  }

  async cancelRequest(id: number, reason = "test cancellation"): Promise<void> {
    await this.transport.send({
      jsonrpc: "2.0",
      method: "notifications/cancelled",
      params: { requestId: id, reason },
    });
  }

  async closeClientTransport(): Promise<void> {
    await this.transport.close();
  }

  async close(): Promise<void> {
    try {
      await this.transport.close();
    } catch {
      // Déjà fermé par closeClientTransport dans certains scénarios.
    }
    await this.server.close();
  }
}
