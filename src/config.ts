import { z } from "zod";

import { ConfigError } from "./errors.js";

export type EnvironmentValues = Readonly<Record<string, string | undefined>>;

export interface WitnessConfig {
  readonly apiKey: string;
  readonly baseUrl: string;
  readonly allowedSubjects: readonly string[];
  readonly allowInsecureLocalhost: boolean;
}

const API_KEY_PATTERN = /^gg_live_[A-Za-z0-9_-]{8}_[A-Za-z0-9_-]{43}$/;
const subjectListSchema = z.array(z.string().min(1).max(256)).min(1);
const LOCAL_HTTP_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);

function requiredVariable(
  environment: EnvironmentValues,
  name: string,
): string {
  const value = environment[name];
  if (value === undefined || value.length === 0) {
    throw new ConfigError(name, "is required");
  }
  return value;
}

function parseApiKey(environment: EnvironmentValues): string {
  const value = requiredVariable(environment, "WITNESS_API_KEY");
  if (!API_KEY_PATTERN.test(value)) {
    throw new ConfigError("WITNESS_API_KEY", "has an invalid format");
  }
  return value;
}

function parseInsecureLocalhostFlag(environment: EnvironmentValues): boolean {
  const value = environment.WITNESS_ALLOW_INSECURE_LOCALHOST;
  if (value === undefined) {
    return false;
  }
  if (value !== "true") {
    throw new ConfigError(
      "WITNESS_ALLOW_INSECURE_LOCALHOST",
      'must be exactly "true" when set',
    );
  }
  return true;
}

function hasOnlyRootPathInput(value: string): boolean {
  if (/[\u0000-\u0020]/.test(value)) {
    return false;
  }
  const schemeMatch = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//.exec(value);
  if (schemeMatch === null) {
    return false;
  }
  const afterAuthority = value.slice(schemeMatch[0].length);
  const firstDelimiter = afterAuthority.search(/[/?#\\]/);
  const authority =
    firstDelimiter === -1
      ? afterAuthority
      : afterAuthority.slice(0, firstDelimiter);
  if (authority.includes("@")) {
    return false;
  }
  if (firstDelimiter === -1) {
    return true;
  }
  return afterAuthority.slice(firstDelimiter) === "/";
}

function parseBaseUrl(
  environment: EnvironmentValues,
  allowInsecureLocalhost: boolean,
): string {
  const value = requiredVariable(environment, "WITNESS_BASE_URL");
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ConfigError("WITNESS_BASE_URL", "is not a valid URL");
  }

  const onlyRootPathInput = hasOnlyRootPathInput(value);
  if (
    !onlyRootPathInput ||
    url.pathname !== "/" ||
    url.search !== "" ||
    url.hash !== "" ||
    url.username !== "" ||
    url.password !== ""
  ) {
    throw new ConfigError("WITNESS_BASE_URL", "must be an origin only");
  }

  if (url.protocol === "https:") {
    return url.origin;
  }

  if (
    url.protocol === "http:" &&
    allowInsecureLocalhost &&
    LOCAL_HTTP_HOSTNAMES.has(url.hostname)
  ) {
    return url.origin;
  }

  throw new ConfigError(
    "WITNESS_BASE_URL",
    "must use https, or http only on an allowed localhost host with the explicit flag",
  );
}

function parseAllowedSubjects(
  environment: EnvironmentValues,
): readonly string[] {
  const raw = requiredVariable(environment, "WITNESS_ALLOWED_SUBJECTS");
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch {
    throw new ConfigError(
      "WITNESS_ALLOWED_SUBJECTS",
      "must be a JSON array of unique strings",
    );
  }

  const parsed = subjectListSchema.safeParse(decoded);
  if (!parsed.success) {
    throw new ConfigError(
      "WITNESS_ALLOWED_SUBJECTS",
      "must be a non-empty JSON array of strings of 1 to 256 characters",
    );
  }

  if (new Set(parsed.data).size !== parsed.data.length) {
    throw new ConfigError(
      "WITNESS_ALLOWED_SUBJECTS",
      "must contain unique strings",
    );
  }

  return Object.freeze([...parsed.data]);
}

export function loadConfig(environment: EnvironmentValues): WitnessConfig {
  const apiKey = parseApiKey(environment);
  const allowInsecureLocalhost = parseInsecureLocalhostFlag(environment);
  const baseUrl = parseBaseUrl(environment, allowInsecureLocalhost);
  const allowedSubjects = parseAllowedSubjects(environment);

  return Object.freeze({
    apiKey,
    baseUrl,
    allowedSubjects,
    allowInsecureLocalhost,
  });
}
