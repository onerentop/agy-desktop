import { createAgyClient } from "@agy-desktop/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgyElectronBridge } from "../electron/preload/index.ts";

const ipcOnMock = vi.fn();
const ipcRemoveListenerMock = vi.fn();
const ipcInvokeMock = vi.fn();
const exposeInMainWorldMock = vi.fn();

vi.mock("electron", () => ({
  contextBridge: {
    exposeInMainWorld: exposeInMainWorldMock,
  },
  ipcRenderer: {
    on: ipcOnMock,
    removeListener: ipcRemoveListenerMock,
    invoke: ipcInvokeMock,
  },
  webUtils: {
    getPathForFile: vi.fn(() => ""),
  },
}));

describe("Electron preload subscribe channel allowlist", () => {
  let bridge: AgyElectronBridge;

  beforeEach(async () => {
    vi.resetModules();
    ipcOnMock.mockReset();
    ipcRemoveListenerMock.mockReset();
    ipcInvokeMock.mockReset();
    exposeInMainWorldMock.mockReset();

    await import("../electron/preload/index.ts");
    const call = exposeInMainWorldMock.mock.calls.find(
      (entry) => entry[0] === "__AGY_ELECTRON_BRIDGE__",
    );
    expect(call).toBeDefined();
    bridge = call?.[1] as AgyElectronBridge;
  });

  it("allows all legitimate renderer event channels and cleans up listeners", () => {
    const allowedChannels = [
      "agent:event",
      "mcp:elicitation",
      "preview:state",
      "preview:elementPicked",
      "preview:choiceSelected",
      "preview:consoleEntry",
      "voice:modelProgress",
      "computer:policyChanged",
      "computer:grantNeeded",
      "terminal:data",
      "terminal:exit",
      "terminal:portDetected",
    ];

    for (const channel of allowedChannels) {
      const listener = vi.fn();
      const unsubscribe = bridge.subscribe(channel, listener);
      expect(ipcOnMock).toHaveBeenCalledWith(channel, expect.any(Function));
      unsubscribe();
      expect(ipcRemoveListenerMock).toHaveBeenCalledWith(channel, expect.any(Function));
    }
  });

  it("allows every event subscription channel registered by createAgyClient", () => {
    const subscribedChannels: string[] = [];
    const client = createAgyClient({
      mode: "electron",
      platform: bridge.platform,
      invoke: () => Promise.resolve(undefined) as never,
      subscribe: (channel, listener) => {
        subscribedChannels.push(channel);
        return bridge.subscribe(channel, listener);
      },
    });

    for (const namespace of Object.values(client)) {
      if (!namespace || typeof namespace !== "object") continue;
      for (const [methodName, value] of Object.entries(namespace as Record<string, unknown>)) {
        if (!/^on[A-Z]/.test(methodName) || typeof value !== "function") continue;
        const unsubscribe = (value as (listener: () => void) => () => void)(vi.fn());
        expect(typeof unsubscribe).toBe("function");
        unsubscribe();
      }
    }

    expect(subscribedChannels.length).toBeGreaterThan(0);
    expect(subscribedChannels).toContain("mcp:elicitation");
    expect(ipcOnMock).toHaveBeenCalledTimes(subscribedChannels.length);
    expect(ipcRemoveListenerMock).toHaveBeenCalledTimes(subscribedChannels.length);
  });

  it("rejects unauthorized channels without registering on ipcRenderer", () => {
    const unauthorizedChannels = [
      "agy:rpc",
      "agy:remote:event",
      "agy:remote:authRequired",
      "internal:secret",
      "",
    ];

    for (const channel of unauthorizedChannels) {
      expect(() => bridge.subscribe(channel, vi.fn())).toThrow(
        /Unauthorized IPC subscribe channel/i,
      );
    }
    expect(ipcOnMock).not.toHaveBeenCalled();
  });
});
