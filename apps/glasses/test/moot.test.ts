import type { MootSnapshot, MootThreadPage } from "@orrery-vision/shared";
import { noMoot } from "@orrery-vision/shared";
import { describe, expect, it, vi } from "vitest";
import { createMootStore } from "../src/moot.js";

const page = (id: string, subject = id): MootThreadPage => ({ id, subject, messages: [], older: false });

function setup() {
  const session = {
    moot: vi.fn(async (): Promise<MootSnapshot> => noMoot("2026-12-25T00:00:00.000Z")),
    mootThread: vi.fn(async (id: string) => page(id)),
    mootReply: vi.fn(async (): Promise<{ ok: boolean; error?: string }> => ({ ok: true })),
    mootRead: vi.fn(async (): Promise<{ ok: boolean; error?: string }> => ({ ok: true })),
  };
  const changed = vi.fn();
  const failed = vi.fn();
  const store = createMootStore(session, changed, failed);
  return { session, changed, failed, store };
}

describe("moot store", () => {
  it("has nothing until the bridge sends it", () => {
    const { store, changed } = setup();
    expect(store.snapshot()).toBeNull();
    store.accept(noMoot("2026-12-25T00:00:00.000Z"));
    expect(changed).toHaveBeenCalledOnce();
    expect(store.snapshot()?.opened).toEqual({});
  });

  it("sends a reply without the screen's own fields, and passes on the outcome", async () => {
    const { store, session } = setup();
    const reply = { messageId: "m", text: "Yes.", replyKey: "text-1" };
    expect(await store.run({ type: "reply", ...reply })).toEqual({ of: "moot", ok: true, detail: undefined });
    expect(session.mootReply).toHaveBeenCalledWith(reply);
    session.mootReply.mockResolvedValueOnce({ ok: false, error: "Already handled" });
    expect(await store.run({ type: "reply", ...reply })).toEqual({ of: "moot", ok: false, detail: "Already handled" });
    session.mootReply.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    expect(await store.run({ type: "reply", ...reply })).toEqual({ of: "moot", ok: false, detail: "The bridge can't be reached." });
    expect(await store.run({ type: "read", messageIds: ["m"] })).toMatchObject({ ok: true });
    expect(session.mootRead).toHaveBeenCalledWith({ messageIds: ["m"] });
  });

  it("keeps threads across snapshots, and the text when a refresh fails", async () => {
    const { store, session, failed } = setup();
    store.accept(noMoot("2026-12-25T00:00:00.000Z"));
    expect(await store.run({ type: "open", threadId: "t" })).toBeNull();
    store.accept(noMoot("2026-12-25T00:00:00.000Z"));
    expect(store.snapshot()?.opened?.t?.page?.id).toBe("t");
    session.mootThread.mockRejectedValue(new Error("Bridge returned 502"));
    await store.run({ type: "open", threadId: "t" });
    expect(store.snapshot()?.opened?.t?.page?.id).toBe("t");
    await store.run({ type: "open", threadId: "u" });
    expect(store.snapshot()?.opened?.u).toEqual({ error: "Bridge returned 502" });
    expect(failed).toHaveBeenCalledTimes(2);
  });

  it("ignores an older answer that arrives late, and forgets old threads", async () => {
    const { store, session } = setup();
    store.accept(noMoot("2026-12-25T00:00:00.000Z"));
    let slow: (value: MootThreadPage) => void = () => {};
    session.mootThread.mockImplementationOnce(() => new Promise((resolve) => (slow = resolve)));
    const first = store.run({ type: "open", threadId: "t" });
    session.mootThread.mockResolvedValueOnce(page("t", "new"));
    await store.run({ type: "open", threadId: "t" });
    slow(page("t", "old"));
    await first;
    expect(store.snapshot()?.opened?.t?.page?.subject).toBe("new");
    for (let index = 0; index < 12; index += 1) await store.run({ type: "open", threadId: `x${index}` });
    expect(Object.keys(store.snapshot()?.opened ?? {})).toHaveLength(12);
    expect(store.snapshot()?.opened?.t).toBeUndefined();
  });
});
