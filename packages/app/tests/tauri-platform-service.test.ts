import { afterEach, expect, it, vi } from "vitest";
import { TauriPlatformService } from "../src/lib/platform/tauri-platform-service";

afterEach(() => vi.unstubAllGlobals());

it("retries a redirected WebDAV GET when Headers rejects a Chinese filename", async () => {
  const invoke = vi
    .fn()
    .mockResolvedValueOnce(1)
    .mockResolvedValueOnce({
      status: 200,
      statusText: "OK",
      url: "https://cdn.example/book.pdf",
      headers: [["Content-Disposition", 'attachment; filename="大模型基础 完整版.pdf"']],
      rid: 2,
    })
    .mockResolvedValue(Uint8Array.of(1));
  vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke } });
  const url = "https://dav.example/book.pdf";
  const options = { method: "GET", headers: { Authorization: "Basic test" } };
  const nativeFetch = vi.fn().mockResolvedValue(new Response("%PDF-1.6"));
  vi.stubGlobal("fetch", nativeFetch);

  const response = await new TauriPlatformService().fetch(url, options);

  expect(nativeFetch).toHaveBeenCalledWith(url, options);
  expect(await response.text()).toBe("%PDF-1.6");
});
