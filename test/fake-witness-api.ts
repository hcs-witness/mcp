import { createServer, type Server, type ServerResponse } from "node:http";

export interface RecordedRequest {
  method: string;
  url: string;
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
): void {
  response.writeHead(statusCode, {
    "content-type": contentType,
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(body));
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

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => {
      if (error instanceof Error) {
        reject(error);
      } else {
        resolve();
      }
    });
  });
}

export async function startFakeWitnessApi(): Promise<FakeWitnessApi> {
  const requests: RecordedRequest[] = [];
  const server = createServer((request, response) => {
    requests.push({
      method: request.method ?? "",
      url: request.url ?? "",
    });

    if (request.method === "GET" && request.url === "/health/live") {
      sendJson(response, 200, { status: "ok" });
      return;
    }

    sendJson(
      response,
      404,
      {
        type: "about:blank",
        title: "Not Found",
        status: 404,
        code: "NOT_FOUND",
      },
      "application/problem+json",
    );
  });

  await listen(server);
  const address = server.address();
  if (address === null || typeof address === "string") {
    await closeServer(server);
    throw new Error("fake Witness API did not bind to a TCP port");
  }
  const port = address.port;

  return {
    url: `http://127.0.0.1:${String(port)}`,
    requests,
    close: () => closeServer(server),
  };
}
