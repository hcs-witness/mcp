const REQUIRED_ENVIRONMENT_VARIABLES = Object.freeze([
  "WITNESS_API_KEY",
  "WITNESS_BASE_URL",
  "WITNESS_ALLOWED_SUBJECTS",
] as const);

export type EnvironmentValues = Readonly<Record<string, string | undefined>>;

export function missingRequiredEnvironmentVariables(
  environment: EnvironmentValues,
): string[] {
  return REQUIRED_ENVIRONMENT_VARIABLES.filter((name) => {
    const value = environment[name];
    return value === undefined || value.length === 0;
  });
}
