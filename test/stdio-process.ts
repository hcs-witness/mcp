import { spawn, type ChildProcess } from "node:child_process";

export interface JsonRpcMessage {
  readonly jsonrpc?: string;
  readonly id?: number;
  readonly method?: string;
  readonly result?: unknown;
  readonly error?: unknown;
  readonly params?: unknown;
}

export class StdioClientProcess {
  readonly child: ChildProcess;
  readonly stdoutLines: string[] = [];
  readonly stderrChunks: string[] = [];
  private buffer = "";
  private readonly waiters = new Map<
    number,
    { resolve: (message: JsonRpcMessage) => void; reject: (e: Error) => void }
  >();
  private readonly exitPromise: Promise<number | null>;

  constructor(binPath: string, env: NodeJS.ProcessEnv) {
    this.child = spawn(process.execPath, [binPath], {
      env: { PATH: process.env.PATH ?? "", ...env },
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.child.stdout?.setEncoding("utf8");
    this.child.stderr?.setEncoding("utf8");
    this.child.stdout?.on("data", (chunk: string) => {
      this.buffer += chunk;
      let index = this.buffer.indexOf("\n");
      while (index >= 0) {
        const line = this.buffer.slice(0, index);
        this.buffer = this.buffer.slice(index + 1);
        if (line.trim().length > 0) {
          this.stdoutLines.push(line);
          this.dispatch(line);
        }
        index = this.buffer.indexOf("\n");
      }
    });
    this.child.stderr?.on("data", (chunk: string) => {
      this.stderrChunks.push(chunk);
    });
    this.exitPromise = new Promise((resolve) => {
      this.child.once("exit", (code) => {
        resolve(code);
      });
    });
  }

  private dispatch(line: string): void {
    let message: JsonRpcMessage;
    try {
      message = JSON.parse(line) as JsonRpcMessage;
    } catch {
      return;
    }
    if (typeof message.id === "number") {
      const waiter = this.waiters.get(message.id);
      if (waiter !== undefined) {
        this.waiters.delete(message.id);
        waiter.resolve(message);
      }
    }
  }

  send(message: Record<string, unknown>): void {
    this.child.stdin?.write(`${JSON.stringify(message)}\n`);
  }

  async request(
    id: number,
    method: string,
    params?: Record<string, unknown>,
  ): Promise<JsonRpcMessage> {
    const outcome = new Promise<JsonRpcMessage>((resolve, reject) => {
      this.waiters.set(id, { resolve, reject });
    });
    this.send({ jsonrpc: "2.0", id, method, params: params ?? {} });
    return this.withTimeout(outcome, 15_000, `response to ${method}`);
  }

  private async withTimeout<T>(
    promise: Promise<T>,
    ms: number,
    label: string,
  ): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`timeout waiting for ${label}`));
      }, ms);
    });
    try {
      return await Promise.race([promise, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  endStdin(): void {
    this.child.stdin?.end();
  }

  signal(name: NodeJS.Signals): void {
    this.child.kill(name);
  }

  async waitExit(ms = 10_000): Promise<number | null> {
    return this.withTimeout(this.exitPromise, ms, "process exit");
  }

  stderr(): string {
    return this.stderrChunks.join("");
  }

  async dispose(): Promise<void> {
    if (this.child.exitCode === null) {
      this.child.kill("SIGKILL");
    }
    await this.exitPromise.catch(() => undefined);
  }
}
