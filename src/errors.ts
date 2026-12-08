export const LOCAL_ERROR_CODES = Object.freeze([
  "SUBJECT_NOT_ALLOWED",
  "INVALID_SUBJECT_SELECTION",
  "INVALID_ID_SELECTION",
  "CONFIG_INVALID",
  "PLATFORM_UNREACHABLE",
  "PLATFORM_TIMEOUT",
  "PLATFORM_UNEXPECTED_RESPONSE",
  "UNEXPECTED_APPROVAL_URL",
] as const);

export type LocalErrorCode = (typeof LOCAL_ERROR_CODES)[number];

export interface ToolErrorProjection {
  readonly code: string;
  readonly title: string;
  readonly retry_after_seconds?: number;
}

const LOCAL_ERROR_TITLES: Readonly<Record<LocalErrorCode, string>> = {
  SUBJECT_NOT_ALLOWED: "Subject is not allowed.",
  INVALID_SUBJECT_SELECTION: "Invalid subject selection.",
  INVALID_ID_SELECTION: "Invalid identifier selection.",
  CONFIG_INVALID: "Invalid configuration.",
  PLATFORM_UNREACHABLE: "Witness platform is unreachable.",
  PLATFORM_TIMEOUT: "Witness platform request timed out.",
  PLATFORM_UNEXPECTED_RESPONSE:
    "Witness platform returned an unexpected response.",
  UNEXPECTED_APPROVAL_URL: "Witness platform returned an approval URL.",
};

export class McpLocalError extends Error {
  readonly code: LocalErrorCode;
  readonly title: string;

  constructor(code: LocalErrorCode) {
    super(LOCAL_ERROR_TITLES[code]);
    this.name = "McpLocalError";
    this.code = code;
    this.title = LOCAL_ERROR_TITLES[code];
  }
}

export class ConfigError extends Error {
  readonly variable: string;

  constructor(variable: string, reason: string) {
    super(`CONFIG_INVALID: ${variable} ${reason}`);
    this.name = "ConfigError";
    this.variable = variable;
  }
}

export class WitnessPlatformError extends Error {
  readonly status: number;
  readonly code: string;
  readonly title: string;
  readonly retryAfterSeconds?: number;

  constructor(
    status: number,
    code: string,
    title: string,
    retryAfterSeconds?: number,
  ) {
    super(title);
    this.name = "WitnessPlatformError";
    this.status = status;
    this.code = code;
    this.title = title;
    if (retryAfterSeconds !== undefined) {
      this.retryAfterSeconds = retryAfterSeconds;
    }
  }
}

export class WitnessRequestAbortedError extends Error {
  constructor() {
    super("The request was aborted.");
    this.name = "AbortError";
  }
}

export function projectToolError(error: unknown): ToolErrorProjection {
  if (error instanceof WitnessPlatformError) {
    return {
      code: error.code,
      title: error.title,
      ...(error.retryAfterSeconds !== undefined
        ? { retry_after_seconds: error.retryAfterSeconds }
        : {}),
    };
  }

  if (error instanceof ConfigError) {
    return {
      code: "CONFIG_INVALID",
      title: LOCAL_ERROR_TITLES.CONFIG_INVALID,
    };
  }

  if (error instanceof McpLocalError) {
    return { code: error.code, title: error.title };
  }

  return {
    code: "PLATFORM_UNREACHABLE",
    title: LOCAL_ERROR_TITLES.PLATFORM_UNREACHABLE,
  };
}
