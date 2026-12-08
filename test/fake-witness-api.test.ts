import { describe, expect, it } from "vitest";

import { startFakeWitnessApi } from "./fake-witness-api.js";

describe("fake Witness API", () => {
  it("serves a local health response and records the request", async () => {
    const api = await startFakeWitnessApi();
    try {
      const response = await fetch(`${api.url}/health/live`);

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ status: "ok" });
      expect(api.requests).toHaveLength(1);
      expect(api.requests[0]).toMatchObject({
        method: "GET",
        url: "/health/live",
        body: "",
      });
    } finally {
      await api.close();
    }
  });

  it("returns an RFC 9457 shaped 404 for an unknown path", async () => {
    const api = await startFakeWitnessApi();
    try {
      const response = await fetch(`${api.url}/v1/unknown`);
      const body: unknown = await response.json();

      expect(response.status).toBe(404);
      expect(response.headers.get("content-type")).toBe(
        "application/problem+json",
      );
      expect(body).toMatchObject({ status: 404, code: "NOT_FOUND" });
    } finally {
      await api.close();
    }
  });
});
