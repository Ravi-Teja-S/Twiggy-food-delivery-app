import { describe, expect, it } from "vitest";
import { z } from "zod";
import { readJson } from "@/lib/http";

const schema = z.object({ text: z.string() });

describe("bounded JSON request parsing", () => {
  it("rejects a declared oversized body before reading it", async () => {
    const request = new Request("http://localhost/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json", "content-length": String(65 * 1024) },
      body: JSON.stringify({ text: "hello" }),
    });

    await expect(readJson(request, schema)).rejects.toMatchObject({ status: 413 });
  });

  it("stops an oversized streamed body even when its declared size is absent", async () => {
    let cancelled = false;
    const request = new Request("http://localhost/api/chat", {
      method: "POST",
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(32 * 1024));
          controller.enqueue(new Uint8Array(33 * 1024));
        },
        cancel() {
          cancelled = true;
        },
      }),
      duplex: "half",
    } as RequestInit);

    await expect(readJson(request, schema)).rejects.toMatchObject({ status: 413 });
    expect(cancelled).toBe(true);
  });
});
