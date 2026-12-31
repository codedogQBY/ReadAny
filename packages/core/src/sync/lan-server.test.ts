import { afterEach, describe, expect, it, vi } from "vitest";
import { type IPlatformService, setPlatformService } from "../services/platform";
import { createLANServer, isDialableLanAddress } from "./lan-server";

describe("isDialableLanAddress", () => {
  it("accepts LAN addresses a peer can reach", () => {
    expect(isDialableLanAddress("192.168.57.185")).toBe(true); // USB tethering
    expect(isDialableLanAddress("192.168.1.100")).toBe(true); // Wi-Fi
    expect(isDialableLanAddress("10.84.37.34")).toBe(true);
    expect(isDialableLanAddress("172.16.5.9")).toBe(true);
  });

  it("rejects the sentinel auto-detection returns when it cannot tell", () => {
    // expo-network documents 0.0.0.0 as "the IP address could not be retrieved"
    // and reports it whenever the Android device is off Wi-Fi — sharing a
    // connection over USB tethering, for instance. It used to be published as
    // the address peers should dial.
    expect(isDialableLanAddress("0.0.0.0")).toBe(false);
  });

  it("rejects addresses no peer could ever dial", () => {
    expect(isDialableLanAddress("127.0.0.1")).toBe(false); // loopback
    expect(isDialableLanAddress("169.254.203.33")).toBe(false); // link-local
    expect(isDialableLanAddress("224.0.0.1")).toBe(false); // multicast
    expect(isDialableLanAddress("255.255.255.255")).toBe(false); // broadcast
  });

  it("rejects missing and malformed values", () => {
    expect(isDialableLanAddress("")).toBe(false);
    expect(isDialableLanAddress(null)).toBe(false);
    expect(isDialableLanAddress(undefined)).toBe(false);
    expect(isDialableLanAddress("192.168.57")).toBe(false); // too few octets
    expect(isDialableLanAddress("192.168.57.1.2")).toBe(false); // too many
    expect(isDialableLanAddress("192.168.57.300")).toBe(false); // out of range
    expect(isDialableLanAddress("not-an-ip")).toBe(false);
  });

  it("rejects IPv6 values", () => {
    expect(isDialableLanAddress("::1")).toBe(false);
    expect(isDialableLanAddress("fe80::1")).toBe(false);
    expect(isDialableLanAddress("::ffff:192.168.1.1")).toBe(false);
  });
});

describe("LANServer stop cleanup", () => {
  afterEach(() => {
    setPlatformService(null as unknown as IPlatformService);
  });

  it("notifies the platform even when the server is already idle", async () => {
    const stopLANServer = vi.fn(async () => {});
    setPlatformService({
      platformType: "web",
      isMobile: false,
      isDesktop: false,
      stopLANServer,
    } as unknown as IPlatformService);

    const server = createLANServer({ deviceName: "Test" });
    await server.stop();

    expect(stopLANServer).toHaveBeenCalledTimes(1);
    expect(server.getStatus()).toBe("idle");
  });

  it("lets the UI clear a stale backend handle after a failed start", async () => {
    const stopLANServer = vi.fn(async () => {});
    setPlatformService({
      platformType: "web",
      isMobile: false,
      isDesktop: false,
      getLocalIP: async () => "192.168.1.50",
      startLANServer: async () => {
        throw new Error("LAN server already running");
      },
      stopLANServer,
    } as unknown as IPlatformService);

    const server = createLANServer({ deviceName: "Test" });
    await expect(server.start()).rejects.toThrow("LAN server already running");
    expect(server.getStatus()).toBe("error");

    await server.stop();

    expect(stopLANServer).toHaveBeenCalledTimes(1);
    expect(server.getStatus()).toBe("idle");
  });

  it("cleans up a native server that finishes starting after stop", async () => {
    let resolveStart!: (value: { port: number; server: unknown }) => void;
    const startLANServer = vi.fn(
      () =>
        new Promise<{ port: number; server: unknown }>((resolve) => {
          resolveStart = resolve;
        }),
    );
    const stopLANServer = vi.fn(async () => {});
    setPlatformService({
      platformType: "web",
      isMobile: false,
      isDesktop: false,
      getLocalIP: async () => "192.168.1.50",
      startLANServer,
      stopLANServer,
    } as unknown as IPlatformService);

    const server = createLANServer({ deviceName: "Test" });
    const startPromise = server.start();
    await vi.waitFor(() => expect(startLANServer).toHaveBeenCalled());

    const stopPromise = server.stop();
    resolveStart({ port: 4567, server: { id: "native-1" } });
    await Promise.all([startPromise, stopPromise]);

    expect(server.getStatus()).toBe("idle");
    expect(stopLANServer).toHaveBeenLastCalledWith({ id: "native-1" });
  });
});
