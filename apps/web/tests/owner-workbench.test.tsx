// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";

import { OwnerWorkbench } from "../src/app/admin/creator-applications/owner-workbench";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test.each(["disabled", "enabled"] as const)("reconciles a deposit with identity mode %s", async (mode) => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const reconcilePath = "/api/v1/admin/verification-deposits/reconcile";
  const request = vi.fn<(path: string, init?: RequestInit) => Promise<Response>>()
    .mockImplementation(async (path) => Response.json(path === reconcilePath ? { reconciliation: { kind: "matched" } } : {}));
  vi.stubGlobal("fetch", request);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(<OwnerWorkbench creatorIdentityMode={mode} initialActorUserId="owner"
        selectedApplicant={null} selectedApplication={null} />);
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    const reconcile = Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "Đối soát");
    expect(reconcile).toBeDefined();
    await act(async () => { reconcile!.click(); });

    const form = container.querySelector("form")!;
    const senderName = form.querySelector<HTMLInputElement>('[name="senderName"]');
    const senderLabel = form.querySelector('label[for="sender-name"]');
    if (mode === "enabled") {
      expect(senderLabel?.textContent).toBe("Tên người gửi (theo sao kê)");
      expect(senderName).not.toBeNull();
      senderName!.value = "Synthetic sender";
    } else {
      expect(senderLabel).toBeNull();
      expect(senderName).toBeNull();
    }
    form.querySelector<HTMLInputElement>('[name="receivedAt"]')!.value = "2026-11-24T09:00";
    await act(async () => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });

    const calls = request.mock.calls.filter(([path]) => path === reconcilePath);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.[1]?.method).toBe("POST");
    const payload: unknown = JSON.parse(String(calls[0]?.[1]?.body));
    if (mode === "enabled") expect(payload).toHaveProperty("senderName", "Synthetic sender");
    else expect(payload).not.toHaveProperty("senderName");
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
