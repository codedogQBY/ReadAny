import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.doUnmock("@tauri-apps/plugin-http");
  vi.resetModules();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const headerPayload = {
  status: 200,
  statusText: "OK",
  url: "https://cdn.example/book.pdf",
  headers: [["Content-Disposition", 'attachment; filename="大模型基础 完整版.pdf"']],
  rid: 2,
};

function stubTauriResponse() {
  const invoke = vi
    .fn()
    .mockResolvedValueOnce(1)
    .mockResolvedValueOnce(headerPayload)
    .mockResolvedValue(Uint8Array.of(1));
  vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke } });
}

async function loadService() {
  vi.doUnmock("@tauri-apps/plugin-http");
  vi.resetModules();
  const { TauriPlatformService } = await import("../src/lib/platform/tauri-platform-service");
  return new TauriPlatformService();
}

async function loadServiceWithRejectedFetch(message: string) {
  vi.resetModules();
  vi.doMock("@tauri-apps/plugin-http", () => ({
    fetch: vi.fn().mockRejectedValue(new Error(message)),
  }));
  const { TauriPlatformService } = await import("../src/lib/platform/tauri-platform-service");
  return new TauriPlatformService();
}

it("retries a redirected WebDAV GET when Headers rejects a Chinese filename", async () => {
  stubTauriResponse();
  const url = "https://dav.example/book.pdf";
  const options = { method: "GET", headers: { Authorization: "Basic test" } };
  const nativeFetch = vi.fn().mockResolvedValue(new Response("%PDF-1.6"));
  vi.stubGlobal("fetch", nativeFetch);

  const response = await (await loadService()).fetch(url, options);

  expect(nativeFetch).toHaveBeenCalledWith(url, options);
  expect(await response.text()).toBe("%PDF-1.6");
});

it("retries a WebDAV HEAD exists check when Headers rejects a Chinese filename", async () => {
  stubTauriResponse();
  const url = "https://dav.example/book.pdf";
  const options = { method: "HEAD", headers: { Authorization: "Basic test" } };
  const nativeFetch = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
  vi.stubGlobal("fetch", nativeFetch);

  const response = await (await loadService()).fetch(url, options);

  expect(nativeFetch).toHaveBeenCalledWith(url, options);
  expect(response.status).toBe(200);
});

it("does not retry a non-idempotent request when Headers rejects a Chinese filename", async () => {
  stubTauriResponse();
  const nativeFetch = vi.fn().mockResolvedValue(new Response("nope"));
  vi.stubGlobal("fetch", nativeFetch);

  await expect(
    (await loadService()).fetch("https://dav.example/book.pdf", {
      method: "POST",
      headers: { Authorization: "Basic test" },
      body: "payload",
    }),
  ).rejects.toThrow(/ByteString/);
  expect(nativeFetch).not.toHaveBeenCalled();
});

it.each(["POST", "PUT", "DELETE", "PROPFIND"])(
  "does not fall back to native fetch for %s after a legacy header error",
  async (method) => {
    const nativeFetch = vi.fn().mockResolvedValue(new Response("nope"));
    vi.stubGlobal("fetch", nativeFetch);
    const service = await loadServiceWithRejectedFetch(
      "Failed to construct 'Headers': String contains non ISO-8859-1 code point.",
    );

    await expect(
      service.fetch("https://dav.example/book.pdf", {
        method,
        headers: { Authorization: "Basic test" },
        body: method === "DELETE" ? undefined : "payload",
      }),
    ).rejects.toThrow(/non ISO-8859-1/);
    expect(nativeFetch).not.toHaveBeenCalled();
  },
);

it("still falls back for GET when Tauri reports a legacy ISO-8859-1 header error", async () => {
  const url = "https://dav.example/book.pdf";
  const options = { headers: { Authorization: "Basic test" } };
  const nativeFetch = vi.fn().mockResolvedValue(new Response("%PDF-1.6"));
  vi.stubGlobal("fetch", nativeFetch);
  const service = await loadServiceWithRejectedFetch(
    "Failed to construct 'Headers': String contains non ISO-8859-1 code point.",
  );

  const response = await service.fetch(url, options);

  expect(nativeFetch).toHaveBeenCalledWith(url, options);
  expect(await response.text()).toBe("%PDF-1.6");
});
