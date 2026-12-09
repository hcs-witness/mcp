import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { Socket } from "node:net";

export interface RecordedRequest {
  method: string;
  url: string;
  body: string;
  authorization?: string;
  accept?: string;
  contentType?: string;
  idempotencyKey?: string;
  userAgent?: string;
}

export type FakeWitnessBehavior = { delayMs?: number } & (
  | {
      kind: "json";
      status: number;
      body: unknown;
      contentType?: string;
      headers?: Record<string, string>;
    }
  | {
      kind: "raw";
      status: number;
      body: string;
      contentType: string;
      headers?: Record<string, string>;
    }
  | {
      kind: "idempotent-create";
      body: unknown;
    }
  | { kind: "redirect"; location: string }
  | { kind: "hang" }
  | { kind: "destroy" }
  | { kind: "sequence"; steps: readonly FakeWitnessBehavior[] }
);

export interface FakeWitnessApiOptions {
  readonly routes?: Readonly<Record<string, FakeWitnessBehavior>>;
}

export interface FakeWitnessApi {
  readonly url: string;
  readonly requests: readonly RecordedRequest[];
  close(): Promise<void>;
}

function sendJson(
  response: ServerResponse,
  statusCode: number,
  body: unknown,
  contentType = "application/json",
  headers: Record<string, string> = {},
): void {
  response.writeHead(statusCode, {
    "content-type": contentType,
    "cache-control": "no-store",
    ...headers,
  });
  response.end(JSON.stringify(body));
}

function problemDetails(status: number, code: string, title: string): unknown {
  return {
    type: "about:blank",
    title,
    status,
    detail: "fake detailed problem information",
    instance: "/v1/fake",
    request_id: "fake-request-id",
    code,
  };
}

function listen(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
}

function closeServer(
  server: Server,
  timers: ReadonlySet<NodeJS.Timeout>,
): Promise<void> {
  return new Promise((resolve, reject) => {
    for (const timer of timers) {
      clearTimeout(timer);
    }
    server.close((error) => {
      if (error instanceof Error) {
        reject(error);
      } else {
        resolve();
      }
    });
    server.closeAllConnections();
  });
}

async function readRequestBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request as AsyncIterable<Uint8Array>) {
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

function executeBehavior(
  behavior: FakeWitnessBehavior,
  request: IncomingMessage,
  response: ServerResponse,
  timers: Set<NodeJS.Timeout>,
  body: string,
  idempotencyStore: Map<string, { requestBody: string; responseBody: unknown }>,
  sequenceState?: { callIndex: number },
): void {
  if (behavior.kind === "sequence") {
    const index = Math.min(
      sequenceState?.callIndex ?? 0,
      behavior.steps.length - 1,
    );
    const step = behavior.steps[index];
    if (step === undefined) {
      throw new Error("sequence behavior without steps");
    }
    executeBehavior(
      step,
      request,
      response,
      timers,
      body,
      idempotencyStore,
      sequenceState,
    );
    return;
  }
  const respond = (): void => {
    if (behavior.kind === "json") {
      sendJson(
        response,
        behavior.status,
        behavior.body,
        behavior.contentType ?? "application/json",
        behavior.headers ?? {},
      );
      return;
    }
    if (behavior.kind === "raw") {
      response.writeHead(behavior.status, {
        "content-type": behavior.contentType,
        "cache-control": "no-store",
        ...(behavior.headers ?? {}),
      });
      response.end(behavior.body);
      return;
    }
    if (behavior.kind === "idempotent-create") {
      const key = request.headers["idempotency-key"];
      if (typeof key !== "string") {
        sendJson(
          response,
          400,
          problemDetails(400, "IDEMPOTENCY_KEY_REQUIRED", "Bad Request"),
          "application/problem+json",
        );
        return;
      }
      const existing = idempotencyStore.get(key);
      if (existing !== undefined && existing.requestBody !== body) {
        sendJson(
          response,
          422,
          problemDetails(
            422,
            "IDEMPOTENCY_KEY_REUSED",
            "Unprocessable Content",
          ),
          "application/problem+json",
        );
        return;
      }
      if (existing === undefined) {
        idempotencyStore.set(key, {
          requestBody: body,
          responseBody: behavior.body,
        });
      }
      sendJson(response, 201, existing?.responseBody ?? behavior.body);
      return;
    }
    if (behavior.kind === "redirect") {
      response.writeHead(302, { location: behavior.location });
      response.end();
      return;
    }
    if (behavior.kind === "destroy") {
      request.socket.destroy();
      return;
    }
    // kind "hang": no response, to check the fail-closed behavior on timeout.
  };

  if (behavior.delayMs === undefined) {
    respond();
    return;
  }
  const timer = setTimeout(() => {
    timers.delete(timer);
    respond();
  }, behavior.delayMs);
  timers.add(timer);
}

function recordRequest(
  request: IncomingMessage,
  body: string,
): RecordedRequest {
  const recorded: RecordedRequest = {
    method: request.method ?? "",
    url: request.url ?? "",
    body,
  };
  if (typeof request.headers.authorization === "string") {
    recorded.authorization = request.headers.authorization;
  }
  if (typeof request.headers.accept === "string") {
    recorded.accept = request.headers.accept;
  }
  if (typeof request.headers["content-type"] === "string") {
    recorded.contentType = request.headers["content-type"];
  }
  if (typeof request.headers["idempotency-key"] === "string") {
    recorded.idempotencyKey = request.headers["idempotency-key"];
  }
  if (typeof request.headers["user-agent"] === "string") {
    recorded.userAgent = request.headers["user-agent"];
  }
  return recorded;
}

export async function startFakeWitnessApi(
  options: FakeWitnessApiOptions = {},
): Promise<FakeWitnessApi> {
  const requests: RecordedRequest[] = [];
  const routes = new Map(Object.entries(options.routes ?? {}));
  const timers = new Set<NodeJS.Timeout>();
  const idempotencyStore = new Map<
    string,
    { requestBody: string; responseBody: unknown }
  >();
  const sockets = new Set<Socket>();
  const callCounts = new Map<string, number>();

  const server = createServer((request, response) => {
    void readRequestBody(request)
      .then((body) => {
        requests.push(recordRequest(request, body));
        const routeKey = `${request.method ?? ""} ${request.url ?? ""}`;
        const behavior =
          routes.get(routeKey) ??
          (routeKey === "GET /health/live"
            ? { kind: "json" as const, status: 200, body: { status: "ok" } }
            : {
                kind: "json" as const,
                status: 404,
                body: problemDetails(404, "NOT_FOUND", "Not Found"),
                contentType: "application/problem+json",
              });
        const callIndex = callCounts.get(routeKey) ?? 0;
        callCounts.set(routeKey, callIndex + 1);
        executeBehavior(
          behavior,
          request,
          response,
          timers,
          body,
          idempotencyStore,
          { callIndex },
        );
      })
      .catch(() => {
        request.socket.destroy();
      });
  });

  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => {
      sockets.delete(socket);
    });
  });

  await listen(server);
  const address = server.address();
  if (address === null || typeof address === "string") {
    await closeServer(server, timers);
    throw new Error("fake Witness API did not bind to a TCP port");
  }
  const port = address.port;

  return {
    url: `http://127.0.0.1:${String(port)}`,
    requests,
    close: () => closeServer(server, timers),
  };
}

export function fakeProblemBehavior(
  status: number,
  code: string,
  title: string,
  retryAfterSeconds?: number,
): FakeWitnessBehavior {
  return {
    kind: "json",
    status,
    body: problemDetails(status, code, title),
    contentType: "application/problem+json",
    ...(retryAfterSeconds === undefined
      ? {}
      : { headers: { "retry-after": String(retryAfterSeconds) } }),
  };
}
