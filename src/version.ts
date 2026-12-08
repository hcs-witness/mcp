import { readFileSync } from "node:fs";

import { z } from "zod";

const packageMetadataSchema = z.looseObject({
  version: z.string().min(1),
});

const rawMetadata: unknown = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
);

export const PACKAGE_VERSION = packageMetadataSchema.parse(rawMetadata).version;
