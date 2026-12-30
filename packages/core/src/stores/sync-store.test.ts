import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IPlatformService } from "../services/platform";
import type { ISyncBackend, SyncConfig } from "../sync/sync-backend";
import type { SyncResult } from "../sync/sync-types";

const mockPlatformService = vi.hoisted(() => ({
  platformType: "desktop" as const,
  isMobile: false,
  isDesktop: true,
  kvGetItem: vi.fn(),
  kvSetItem: vi.fn(),
  kvRemoveItem: vi.fn(),
  kvGetAllKeys: vi.fn(),
  isOnWifi: vi.fn(),
}));

const mockBackend = vi.hoisted(() => ({
  type: "webdav" as const,
  testConnection: vi.fn<() => Promise<boolean>>(),
  getJSON: vi.fn<() => Promise<unknown>>(),
}));

const mockLanBackend = vi.hoisted(() => ({
  type: "lan" as const,
  getJSON: vi.fn<() => Promise<unknown>>(),
}));

const factoryMocks = vi.hoisted(() => ({
  createSyncBackend: vi.fn(() => mockBackend),
  getSecretKeyForBackend: vi.fn((type: "webdav" | "s3") =>
    type === "webdav" ? "sync_webdav_password" : "sync_s3_secret_key",
  ),
}));

const syncMocks = vi.hoisted(() => ({
  runSimpleSync: vi.fn(),
  syncFiles: vi.fn(),
}));

const journalMocks = vi.hoisted(() => ({
  runReadingJournalSync: vi.fn(),
}));

const libraryEventMocks = vi.hoisted(() => ({
  emitLibraryChanged: vi.fn(),
}));

const readingSessionMocks = vi.hoisted(() => ({
  useReadingSessionStore: {
    getState: vi.fn(() => ({
      saveCurrentSession: vi.fn().mockResolvedValue(undefined),
    })),
  },
}));

vi.mock("../services/platform", () => ({
  getPlatformService: () => mockPlatformService as unknown as IPlatformService,
}));

vi.mock("../sync/sync-backend-factory", () => factoryMocks);
vi.mock("../sync/simple-sync", () => syncMocks);
vi.mock("../sync/per-book-sync", () => ({ runPerBookSync: syncMocks.runSimpleSync }));
vi.mock("../sync/reading-journal-sync", () => journalMocks);
vi.mock("../sync/sync-files", () => syncMocks);
vi.mock("../events/library-events", () => libraryEventMocks);
vi.mock("./reading-session-store", () => readingSessionMocks);

const { useSyncStore } = await import("./sync-store");
const { eventBus } = await import("../utils/event-bus");

const baseConfig: SyncConfig = {
  type: "webdav",
  url: "http://example.com",
  username: "alice",
  remoteRoot: "readany",
  autoSync: false,
  syncIntervalMins: 30,
  wifiOnly: false,
  notifyOnComplete: true,
};

function resetSyncStore() {
  useSyncStore.setState({
    config: null,
    isConfigured: false,
    backendType: null,
    status: "idle",
    lastSyncAt: null,
    lastResult: null,
    error: null,
    progress: null,
    pendingDirection: null,
  });
}

function getWebDavConfigFromState() {
  const config = useSyncStore.getState().config;
  expect(config?.type).toBe("webdav");
  if (!config || config.type !== "webdav") {
    throw new Error("Expected a WebDAV sync config in store state");
  }
  return config;
}

describe("useSyncStore", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetSyncStore();
    mockPlatformService.kvGetItem.mockResolvedValue(null);
    mockPlatformService.kvSetItem.mockResolvedValue(undefined);
    mockPlatformService.kvRemoveItem.mockResolvedValue(undefined);
    mockPlatformService.kvGetAllKeys.mockResolvedValue([]);
    mockPlatformService.isOnWifi.mockResolvedValue(true);
    factoryMocks.createSyncBackend.mockReturnValue(mockBackend);
    mockBackend.testConnection.mockResolvedValue(true);
    mockBackend.getJSON.mockResolvedValue(null);
    mockLanBackend.getJSON.mockResolvedValue({
      lastModifiedAt: 123,
      uploadedBy: "ReadAny Desktop",
      appVersion: "1.0.0",
      schemaVersion: 1,
    });
    syncMocks.runSimpleSync.mockResolvedValue({
      success: true,
      filesUploaded: 2,
      filesDownloaded: 1,
      filesUploadFailed: 0,
      filesDownloadFailed: 0,
    });
    syncMocks.syncFiles.mockResolvedValue({
      filesUploaded: 0,
      filesDownloaded: 0,
      filesUploadFailed: 0,
      filesDownloadFailed: 0,
    });
    journalMocks.runReadingJournalSync.mockResolvedValue({
      success: true,
      changes: 3,
      filesUploaded: 1,
      filesDownloaded: 0,
      filesUploadFailed: 0,
      filesDownloadFailed: 0,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("loads config and restores persisted runtime state", async () => {
    mockPlatformService.kvGetItem.mockImplementation(async (key: string) => {
      if (key === "sync_config") {
        return JSON.stringify(baseConfig);
      }
      if (key === "sync_webdav_password") {
        return "secret";
      }
      if (key === "sync_runtime_state") {
        return JSON.stringify({
          lastSyncAt: 1234,
          lastResult: {
            success: true,
            direction: "upload",
            filesUploaded: 1,
            filesDownloaded: 0,
            filesUploadFailed: 0,
            filesDownloadFailed: 0,
            durationMs: 5,
          },
        });
      }
      return null;
    });

    await useSyncStore.getState().loadConfig();

    expect(useSyncStore.getState()).toMatchObject({
      config: baseConfig,
      isConfigured: true,
      backendType: "webdav",
      lastSyncAt: 1234,
      lastResult: {
        success: true,
        direction: "upload",
        filesUploaded: 1,
        filesDownloaded: 0,
        filesUploadFailed: 0,
        filesDownloadFailed: 0,
        durationMs: 5,
      },
    });
  });

  it("saves WebDAV config and secret", async () => {
    mockPlatformService.kvGetItem.mockResolvedValue("saved-secret");

    await useSyncStore
      .getState()
      .saveWebDavConfig("http://example.com///", "alice", "password", true);

    const savedConfigCall = mockPlatformService.kvSetItem.mock.calls.find(
      ([key]) => key === "sync_config",
    );
    expect(savedConfigCall).toBeTruthy();
    expect(JSON.parse(savedConfigCall?.[1] as string)).toEqual({
      ...baseConfig,
      allowInsecure: true,
      concurrency: 2,
    });
    expect(mockPlatformService.kvSetItem).toHaveBeenCalledWith("sync_webdav_password", "password");
    expect(useSyncStore.getState()).toMatchObject({
      isConfigured: true,
      backendType: "webdav",
      config: {
        ...baseConfig,
        allowInsecure: true,
      },
    });
  });

  it("sanitizes WebDAV URL control characters when saving config", async () => {
    mockPlatformService.kvGetItem.mockResolvedValue("saved-secret");

    await useSyncStore
      .getState()
      .saveWebDavConfig("https://dav.example.com/root/\n", "alice", "password", false);

    const savedConfigCall = mockPlatformService.kvSetItem.mock.calls.find(
      ([key]) => key === "sync_config",
    );
    expect(savedConfigCall).toBeTruthy();
    expect(JSON.parse(savedConfigCall?.[1] as string)).toMatchObject({
      type: "webdav",
      url: "https://dav.example.com/root",
      username: "alice",
      remoteRoot: "readany",
    });
  });

  it("saves custom WebDAV remote root and preserves path casing", async () => {
    mockPlatformService.kvGetItem.mockResolvedValue("saved-secret");

    await useSyncStore
      .getState()
      .saveWebDavConfig(
        "https://dav.example.com/root/",
        "alice",
        "password",
        false,
        " /Apps//ReadAny-Sync/ ",
      );

    const savedConfigCall = mockPlatformService.kvSetItem.mock.calls.find(
      ([key]) => key === "sync_config",
    );
    expect(savedConfigCall).toBeTruthy();
    expect(JSON.parse(savedConfigCall?.[1] as string)).toMatchObject({
      type: "webdav",
      url: "https://dav.example.com/root",
      username: "alice",
      remoteRoot: "Apps/ReadAny-Sync",
    });
  });

  it("keeps WebDAV and S3 configs in separate persisted slots", async () => {
    const storage = new Map<string, string>();
    mockPlatformService.kvGetItem.mockImplementation(
      async (key: string) => storage.get(key) ?? null,
    );
    mockPlatformService.kvSetItem.mockImplementation(async (key: string, value: string) => {
      storage.set(key, value);
    });

    await useSyncStore
      .getState()
      .saveWebDavConfig("https://dav.example.com/root", "alice", "webdav-secret", true, "dav-root");
    await useSyncStore.getState().saveS3Config(
      {
        endpoint: "https://s3.example.com",
        region: "auto",
        bucket: "readany",
        remoteRoot: "s3-root",
        accessKeyId: "access-key",
        pathStyle: true,
      },
      "s3-secret",
    );

    expect(JSON.parse(storage.get("sync_webdav_config") ?? "{}")).toMatchObject({
      type: "webdav",
      url: "https://dav.example.com/root",
      username: "alice",
      remoteRoot: "dav-root",
      allowInsecure: true,
    });
    expect(JSON.parse(storage.get("sync_s3_config") ?? "{}")).toMatchObject({
      type: "s3",
      endpoint: "https://s3.example.com",
      bucket: "readany",
      remoteRoot: "s3-root",
      accessKeyId: "access-key",
      pathStyle: true,
    });
    expect(storage.get("sync_active_backend")).toBe("s3");

    const savedWebDav = await useSyncStore.getState().loadBackendConfig("webdav");
    expect(savedWebDav).toMatchObject({
      type: "webdav",
      url: "https://dav.example.com/root",
      username: "alice",
      remoteRoot: "dav-root",
    });
  });

  it("sanitizes persisted WebDAV URL when loading config", async () => {
    mockPlatformService.kvGetItem.mockImplementation(async (key: string) => {
      if (key === "sync_config") {
        return JSON.stringify({
          ...baseConfig,
          url: "https://dav.example.com/root/\n",
        } satisfies SyncConfig);
      }
      if (key === "sync_webdav_password") {
        return "password";
      }
      return null;
    });

    await useSyncStore.getState().loadConfig();

    expect(getWebDavConfigFromState().url).toBe("https://dav.example.com/root");
    expect(useSyncStore.getState().isConfigured).toBe(true);
  });

  it("clamps sync interval updates to the supported range", async () => {
    useSyncStore.setState({
      config: baseConfig,
      isConfigured: true,
      backendType: "webdav",
    });

    await useSyncStore.getState().setSyncIntervalMins(1);
    expect(getWebDavConfigFromState().syncIntervalMins).toBe(5);

    await useSyncStore.getState().setSyncIntervalMins(999);
    expect(getWebDavConfigFromState().syncIntervalMins).toBe(720);
  });

  it("syncSimple success updates runtime state and emits completion", async () => {
    const emitSpy = vi.spyOn(eventBus, "emit");

    const result = await useSyncStore.getState().syncSimple(mockBackend as unknown as ISyncBackend);

    expect(result).toMatchObject({
      success: true,
      direction: "upload",
      filesUploaded: 2,
      filesDownloaded: 1,
      filesUploadFailed: 0,
      filesDownloadFailed: 0,
    });
    expect(useSyncStore.getState().status).toBe("idle");
    expect(useSyncStore.getState().lastSyncAt).toEqual(expect.any(Number));
    expect(useSyncStore.getState().lastResult).toMatchObject({
      success: true,
      direction: "upload",
      filesUploaded: 2,
      filesDownloaded: 1,
      filesUploadFailed: 0,
      filesDownloadFailed: 0,
    });
    expect(libraryEventMocks.emitLibraryChanged).toHaveBeenCalled();
    expect(emitSpy).toHaveBeenCalledWith(
      "sync:completed",
      expect.objectContaining({ timestamp: expect.any(Number) }),
    );
    expect(mockPlatformService.kvSetItem).toHaveBeenCalledWith(
      "sync_runtime_state",
      expect.any(String),
    );
  });

  it("syncWithBackend uses incremental receive-only flow for LAN import", async () => {
    const emitSpy = vi.spyOn(eventBus, "emit");
    syncMocks.runSimpleSync.mockResolvedValue({
      success: true,
      changes: 5,
      filesUploaded: 0,
      filesDownloaded: 4,
      filesUploadFailed: 0,
      filesDownloadFailed: 0,
    });

    const result = await useSyncStore
      .getState()
      .syncWithBackend(mockLanBackend as unknown as ISyncBackend);

    expect(syncMocks.runSimpleSync).toHaveBeenCalledWith(mockLanBackend, expect.any(Function), {
      receiveOnly: true,
      forceApply: true,
      fileSyncOptions: {
        downloadRemoteBooks: true,
        disableUploads: true,
        disableRemoteDeletes: true,
      },
    });
    expect(result).toMatchObject({
      success: true,
      direction: "download",
      filesDownloaded: 4,
      filesUploadFailed: 0,
      filesDownloadFailed: 0,
    });
    expect(useSyncStore.getState().status).toBe("idle");
    expect(useSyncStore.getState().lastResult).toMatchObject({
      success: true,
      direction: "download",
      filesDownloaded: 4,
      filesUploadFailed: 0,
      filesDownloadFailed: 0,
    });
    expect(libraryEventMocks.emitLibraryChanged).toHaveBeenCalled();
    expect(emitSpy).toHaveBeenCalledWith(
      "sync:completed",
      expect.objectContaining({ timestamp: expect.any(Number) }),
    );
  });

  it("syncNow download passes receive-only options through to simple sync", async () => {
    useSyncStore.setState({
      config: baseConfig,
      isConfigured: true,
      backendType: "webdav",
    });
    mockPlatformService.kvGetItem.mockImplementation(async (key: string) =>
      key === "sync_webdav_password" ? "secret" : null,
    );

    const result = await useSyncStore.getState().syncNow("download");

    expect(syncMocks.runSimpleSync).toHaveBeenCalledWith(mockBackend, expect.any(Function), {
      receiveOnly: true,
      forceApply: true,
      fileSyncOptions: {
        downloadRemoteBooks: true,
        disableUploads: true,
        disableRemoteDeletes: true,
      },
    });
    expect(result).toMatchObject({
      success: true,
      direction: "download",
      filesUploaded: 2,
      filesDownloaded: 1,
    });
    expect(useSyncStore.getState().lastResult).toMatchObject({
      success: true,
      direction: "download",
    });
  });

  it("syncNow upload passes force-upload options through to simple sync", async () => {
    useSyncStore.setState({
      config: baseConfig,
      isConfigured: true,
      backendType: "webdav",
    });
    mockPlatformService.kvGetItem.mockImplementation(async (key: string) =>
      key === "sync_webdav_password" ? "secret" : null,
    );

    const result = await useSyncStore.getState().syncNow("upload");

    expect(syncMocks.runSimpleSync).toHaveBeenCalledWith(mockBackend, expect.any(Function), {
      fileSyncOptions: {
        forceUploadAll: true,
      },
    });
    expect(result).toMatchObject({
      success: true,
      direction: "upload",
    });
  });

  it("forceFullSync download keeps file transfer receive-only", async () => {
    useSyncStore.setState({
      config: baseConfig,
      isConfigured: true,
      backendType: "webdav",
    });
    mockPlatformService.kvGetItem.mockImplementation(async (key: string) =>
      key === "sync_webdav_password" ? "secret" : null,
    );
    syncMocks.runSimpleSync.mockResolvedValue({
      success: true,
      changes: 2,
      filesUploaded: 0,
      filesDownloaded: 3,
      filesUploadFailed: 0,
      filesDownloadFailed: 0,
    });

    const result = await useSyncStore.getState().forceFullSync("download");

    expect(syncMocks.runSimpleSync).toHaveBeenCalledWith(mockBackend, expect.any(Function), {
      receiveOnly: true,
      forceApply: true,
      fileSyncOptions: {
        forceDownloadAll: true,
        downloadRemoteBooks: true,
        disableUploads: true,
        disableRemoteDeletes: true,
      },
    });
    expect(syncMocks.syncFiles).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      success: true,
      direction: "download",
      filesUploaded: 0,
      filesDownloaded: 3,
      filesUploadFailed: 0,
      filesDownloadFailed: 0,
    });
  });

  it("syncNow returns a connection error when backend test fails", async () => {
    useSyncStore.setState({
      config: baseConfig,
      isConfigured: true,
      backendType: "webdav",
    });
    mockPlatformService.kvGetItem.mockImplementation(async (key: string) =>
      key === "sync_webdav_password" ? "secret" : null,
    );
    mockBackend.testConnection.mockResolvedValue(false);

    const result = await useSyncStore.getState().syncNow();

    expect(result).toEqual({
      success: false,
      direction: "none",
      filesUploaded: 0,
      filesDownloaded: 0,
      filesUploadFailed: 0,
      filesDownloadFailed: 0,
      durationMs: 0,
      error: "无法连接到同步服务器，请检查网络和凭据",
    });
    expect(useSyncStore.getState().status).toBe("error");
    expect(useSyncStore.getState().error).toBe("无法连接到同步服务器，请检查网络和凭据");
  });

  it("syncNow preserves backend connection failure details", async () => {
    useSyncStore.setState({
      config: baseConfig,
      isConfigured: true,
      backendType: "webdav",
    });
    mockPlatformService.kvGetItem.mockImplementation(async (key: string) =>
      key === "sync_webdav_password" ? "secret" : null,
    );
    mockBackend.testConnection.mockRejectedValue(
      new Error("WebDAV 认证失败，请检查用户名和应用密码是否正确。"),
    );

    const result = await useSyncStore.getState().syncNow();

    expect(result).toEqual({
      success: false,
      direction: "none",
      filesUploaded: 0,
      filesDownloaded: 0,
      filesUploadFailed: 0,
      filesDownloadFailed: 0,
      durationMs: 0,
      error: "WebDAV 认证失败，请检查用户名和应用密码是否正确。",
    });
    expect(useSyncStore.getState().status).toBe("error");
    expect(useSyncStore.getState().error).toBe("WebDAV 认证失败，请检查用户名和应用密码是否正确。");
  });

  it("returns the same promise when sync is already in progress", async () => {
    useSyncStore.setState({
      config: baseConfig,
      isConfigured: true,
      backendType: "webdav",
    });
    mockPlatformService.kvGetItem.mockImplementation(async (key: string) =>
      key === "sync_webdav_password" ? "secret" : null,
    );

    let resolveSync: (value: SyncResult | null) => void = () => undefined;
    syncMocks.runSimpleSync.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSync = resolve;
        }),
    );

    const first = useSyncStore.getState().syncNow();
    await vi.waitFor(() => {
      expect(syncMocks.runSimpleSync).toHaveBeenCalledTimes(1);
      expect(mockBackend.testConnection).toHaveBeenCalledTimes(1);
    });

    const second = useSyncStore.getState().syncNow();

    resolveSync({
      success: true,
      direction: "upload",
      filesUploaded: 2,
      filesDownloaded: 1,
      filesUploadFailed: 0,
      filesDownloadFailed: 0,
      durationMs: 0,
    });
    const [firstResult, secondResult] = await Promise.all([first, second]);

    expect(syncMocks.runSimpleSync).toHaveBeenCalledTimes(1);
    expect(mockBackend.testConnection).toHaveBeenCalledTimes(1);
    expect(useSyncStore.getState().status).toBe("idle");
    expect(secondResult).toEqual(firstResult);
  });

  it("keeps the v2 per-book engine when the journal flag is absent or off", async () => {
    await useSyncStore.getState().syncSimple(mockBackend as unknown as ISyncBackend);
    expect(syncMocks.runSimpleSync).toHaveBeenCalledTimes(1);
    expect(journalMocks.runReadingJournalSync).not.toHaveBeenCalled();

    vi.clearAllMocks();
    mockPlatformService.kvGetItem.mockResolvedValue("saved-secret");
    mockBackend.testConnection.mockResolvedValue(true);
    syncMocks.runSimpleSync.mockResolvedValue({
      success: true,
      filesUploaded: 0,
      filesDownloaded: 0,
      filesUploadFailed: 0,
      filesDownloadFailed: 0,
    });
    useSyncStore.setState({
      config: { ...baseConfig, journalEnabled: false, journalScope: "qa-abc12345" } as SyncConfig,
      isConfigured: true,
      backendType: "webdav",
    });
    await useSyncStore.getState().syncSimple(mockBackend as unknown as ISyncBackend);
    expect(syncMocks.runSimpleSync).toHaveBeenCalledTimes(1);
    expect(journalMocks.runReadingJournalSync).not.toHaveBeenCalled();
  });

  it("dispatches reading journal sync when enabled with a QA scope and QA root", async () => {
    const journalConfig: SyncConfig = {
      ...baseConfig,
      remoteRoot: "readany/qa-abc12345",
      journalEnabled: true,
      journalScope: "qa-abc12345",
    };
    useSyncStore.setState({
      config: journalConfig,
      isConfigured: true,
      backendType: "webdav",
    });

    const result = await useSyncStore.getState().syncSimple(mockBackend as unknown as ISyncBackend);

    expect(journalMocks.runReadingJournalSync).toHaveBeenCalledWith(
      mockBackend,
      "qa-abc12345",
      expect.any(Function),
      {
        receiveOnly: false,
        remoteRoot: "readany/qa-abc12345",
        fileSyncOptions: undefined,
      },
    );
    expect(syncMocks.runSimpleSync).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      success: true,
      direction: "upload",
      filesUploaded: 1,
      filesDownloaded: 0,
    });
  });

  it("passes upload and download options to the journal engine", async () => {
    const journalConfig: SyncConfig = {
      ...baseConfig,
      remoteRoot: "readany/qa-abc12345",
      journalEnabled: true,
      journalScope: "qa-abc12345",
      concurrency: 3,
    };
    useSyncStore.setState({ config: journalConfig, isConfigured: true, backendType: "webdav" });
    mockPlatformService.kvGetItem.mockImplementation(async (key: string) =>
      key === "sync_webdav_password" ? "secret" : null,
    );

    await useSyncStore.getState().syncNow("download");
    expect(journalMocks.runReadingJournalSync).toHaveBeenLastCalledWith(
      mockBackend,
      "qa-abc12345",
      expect.any(Function),
      {
        receiveOnly: true,
        remoteRoot: "readany/qa-abc12345",
        fileSyncOptions: {
          downloadRemoteBooks: true,
          disableUploads: true,
          disableRemoteDeletes: true,
          concurrency: 3,
        },
      },
    );
    useSyncStore.setState({ status: "idle" });
    await useSyncStore.getState().syncNow("upload");
    expect(journalMocks.runReadingJournalSync).toHaveBeenLastCalledWith(
      mockBackend,
      "qa-abc12345",
      expect.any(Function),
      {
        receiveOnly: false,
        remoteRoot: "readany/qa-abc12345",
        fileSyncOptions: { forceUploadAll: true, concurrency: 3 },
      },
    );
    expect(syncMocks.runSimpleSync).not.toHaveBeenCalled();
  });

  it("rejects misconfigured journal mode without falling back to v2", async () => {
    useSyncStore.setState({
      config: {
        ...baseConfig,
        remoteRoot: "readany/qa-abc12345",
        journalEnabled: true,
        journalScope: "production",
      } as SyncConfig,
      isConfigured: true,
      backendType: "webdav",
    });
    const badScope = await useSyncStore.getState().syncSimple(mockBackend as unknown as ISyncBackend);
    expect(badScope?.success).toBe(false);
    expect(badScope?.error).toContain("QA scope");

    useSyncStore.setState({
      status: "idle",
      config: {
        ...baseConfig,
        remoteRoot: "readany",
        journalEnabled: true,
        journalScope: "qa-abc12345",
      } as SyncConfig,
    });
    const badRoot = await useSyncStore.getState().syncSimple(mockBackend as unknown as ISyncBackend);
    expect(badRoot?.success).toBe(false);
    expect(badRoot?.error).toContain("QA remote root");
    expect(syncMocks.runSimpleSync).not.toHaveBeenCalled();
    expect(journalMocks.runReadingJournalSync).not.toHaveBeenCalled();
  });

  it("setJournalSync validates, persists and can be disabled", async () => {
    useSyncStore.setState({
      config: { ...baseConfig, remoteRoot: "readany/qa-abc12345" },
      isConfigured: true,
      backendType: "webdav",
    });
    await expect(useSyncStore.getState().setJournalSync(true, "bad")).rejects.toThrow("QA scope");
    await expect(useSyncStore.getState().setJournalSync(true, "qa-abc12345")).resolves.toBeUndefined();
    expect(getWebDavConfigFromState()).toMatchObject({
      journalEnabled: true,
      journalScope: "qa-abc12345",
    });
    expect(mockPlatformService.kvSetItem).toHaveBeenCalledWith(
      "sync_webdav_config",
      expect.stringContaining('"journalEnabled":true'),
    );
    await useSyncStore.getState().setJournalSync(false);
    expect(getWebDavConfigFromState().journalEnabled).toBe(false);
  });

  it("resets sync config, secrets, and runtime state", async () => {
    useSyncStore.setState({
      config: baseConfig,
      isConfigured: true,
      backendType: "webdav",
      lastSyncAt: 123,
      lastResult: {
        success: true,
        direction: "upload",
        filesUploaded: 1,
        filesDownloaded: 0,
        filesUploadFailed: 0,
        filesDownloadFailed: 0,
        durationMs: 1,
      },
      error: "oops",
      progress: {
        phase: "files",
        operation: "upload",
        completedFiles: 1,
        totalFiles: 2,
        message: "syncing",
      },
      pendingDirection: "upload",
    });

    await useSyncStore.getState().resetSync();

    expect(mockPlatformService.kvRemoveItem).toHaveBeenCalledWith("sync_config");
    expect(mockPlatformService.kvRemoveItem).toHaveBeenCalledWith("sync_webdav_password");
    expect(mockPlatformService.kvRemoveItem).toHaveBeenCalledWith("sync_s3_secret_key");
    expect(mockPlatformService.kvRemoveItem).toHaveBeenCalledWith("sync_runtime_state");
    expect(useSyncStore.getState()).toMatchObject({
      config: null,
      isConfigured: false,
      backendType: null,
      status: "idle",
      lastSyncAt: null,
      lastResult: null,
      error: null,
      progress: null,
      pendingDirection: null,
    });
  });
});
