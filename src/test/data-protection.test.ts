/**
 * DP01–DP10 data protection. jsdom has no Web Locks: setup.ts installs an in-process
 * stand-in, so DP10 here checks the version rules between two repositories on one storage;
 * real cross-tab behaviour in a real browser is NOT yet verified: a Playwright E2E test is
 * NOT IMPLEMENTED and is left for a separate phase.
 */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AutosaveQueue } from "@/lib/autosave";
import {
  commitProject,
  createProjectBundle,
  duplicateProjectBundle,
  LocalStorageProjectRepository,
  projectKey,
  StorageQuotaError,
  type ProjectBundle,
} from "@/lib/projectStore";
import {
  getDraft,
  markDraftSynced,
  putDraft,
  resetDraftDbForTests,
  resolveDraft,
  type ProjectDraft,
} from "@/lib/projectDraftStore";

const base = { projectName: "P", clinicName: "C", specialtyName: "牙科" };
const repo = () => new LocalStorageProjectRepository(localStorage);
const withPing = (b: ProjectBundle, v: number): ProjectBundle => ({
  ...b,
  settings: { ...b.settings, spaceAreaPing: v },
});
const stored = (id: string) =>
  JSON.parse(localStorage.getItem(projectKey(id)) ?? "null") as ProjectBundle | null;
const draft = (o: Partial<ProjectDraft> & { bundle: ProjectBundle }): ProjectDraft => ({
  projectId: o.bundle.project.id,
  baseVersion: 0,
  draftVersion: 1,
  revision: 1,
  syncedToMain: false,
  savedAt: "",
  ...o,
});
const flushMicro = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  localStorage.clear();
  resetDraftDbForTests();
});

describe("data protection (DP01–DP10)", () => {
  afterEach(() => vi.useRealTimers());

  it("DP01 400ms debounce saves once and increments the persisted version", async () => {
    vi.useFakeTimers();
    const q = new AutosaveQueue(repo, 400);
    const b = createProjectBundle(base);
    q.setBaseVersion(b.project.id, 0);
    q.schedule(withPing(b, 1));
    q.schedule(withPing(b, 2));
    vi.advanceTimersByTime(399);
    expect(stored(b.project.id)).toBeNull();
    vi.advanceTimersByTime(1);
    expect(stored(b.project.id)?.settings.spaceAreaPing).toBe(2);
    expect(stored(b.project.id)?.version).toBe(1);
    await vi.runAllTimersAsync();
    q.schedule(withPing(b, 3));
    await q.flush();
    expect(stored(b.project.id)?.version).toBe(2);
  });

  it("DP02 pagehide flushes pending edits inside the debounce window", async () => {
    const q = new AutosaveQueue(repo, 400);
    const b = createProjectBundle(base);
    q.setBaseVersion(b.project.id, 0);
    q.schedule(withPing(b, 7));
    window.dispatchEvent(new Event("pagehide"));
    await flushMicro();
    expect(stored(b.project.id)?.settings.spaceAreaPing).toBe(7);
    expect(q.hasPending()).toBe(false);
  });

  it("DP03 pending bundles of two projects are saved under their own keys", async () => {
    const q = new AutosaveQueue(repo, 400);
    const a = createProjectBundle(base);
    const b = createProjectBundle(base);
    q.setBaseVersion(a.project.id, 0);
    q.setBaseVersion(b.project.id, 0);
    q.schedule(withPing(a, 11));
    q.schedule(withPing(b, 22));
    await q.flush();
    expect(stored(a.project.id)?.settings.spaceAreaPing).toBe(11);
    expect(stored(b.project.id)?.settings.spaceAreaPing).toBe(22);
  });

  it("DP04 without Web Locks the formal write fails closed and the edit stays pending", async () => {
    const q = new AutosaveQueue(repo, 400);
    const b = createProjectBundle(base);
    q.setBaseVersion(b.project.id, 0);
    const desc = Object.getOwnPropertyDescriptor(navigator, "locks");
    Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
    try {
      q.schedule(withPing(b, 5));
      await q.flush();
      expect(stored(b.project.id)).toBeNull();
      expect(q.getState(b.project.id).kind).toBe("error");
      expect(q.hasPending(b.project.id)).toBe(true);
    } finally {
      if (desc) Object.defineProperty(navigator, "locks", desc);
    }
    await q.flush(); // retry once locks are available again
    expect(stored(b.project.id)?.settings.spaceAreaPing).toBe(5);
    expect(q.getState(b.project.id).kind).toBe("saved");
    expect(q.hasPending()).toBe(false);
  });

  it("DP05 beforeunload warns only while there is unsaved data", async () => {
    const q = new AutosaveQueue(repo, 400);
    const b = createProjectBundle(base);
    q.setBaseVersion(b.project.id, 0);
    q.schedule(withPing(b, 1));
    const e1 = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(e1);
    expect(e1.defaultPrevented).toBe(true);
    await q.flush();
    const e2 = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(e2);
    expect(e2.defaultPrevented).toBe(false);
  });

  it("DP06 IndexedDB draft writes settle on transaction complete and reject stale revisions", async () => {
    const b = createProjectBundle(base);
    expect(await putDraft(draft({ bundle: withPing(b, 2), revision: 20 }))).toEqual({
      status: "committed",
      revision: 20,
    });
    expect(await putDraft(draft({ bundle: withPing(b, 1), revision: 10 }))).toEqual({
      status: "stale_rejected",
      currentRevision: 20,
    });
    const d = (await getDraft(b.project.id)) as ProjectDraft;
    expect([d.revision, d.bundle.settings.spaceAreaPing]).toEqual([20, 2]);
    // an older successful save must not mark the newer draft as synced
    expect(await markDraftSynced(b.project.id, 10, 1)).toBe(false);
    expect(((await getDraft(b.project.id)) as ProjectDraft).syncedToMain).toBe(false);
    expect(await markDraftSynced(b.project.id, 20, 1)).toBe(true);
  });

  it("DP07 draft/persisted arbitration uses versions, never syncedToMain or updatedAt", () => {
    const b = createProjectBundle(base);
    const d11 = draft({ bundle: b, baseVersion: 10, draftVersion: 11, syncedToMain: true });
    expect(resolveDraft(d11, 10).use).toBe("draft"); // 11 kept even though syncedToMain is wrongly true
    expect(resolveDraft(draft({ bundle: b, draftVersion: 10 }), 10)).toEqual({
      use: "persisted",
      reason: "same_version",
    });
    expect(resolveDraft(draft({ bundle: b, draftVersion: 9 }), 10)).toEqual({
      use: "persisted",
      reason: "draft_older",
    });
    expect(resolveDraft({ projectId: "x", bundle: b }, 10)).toMatchObject({
      use: "persisted",
      reason: "conflict",
    });
    expect(resolveDraft(d11, null)).toMatchObject({ use: "persisted", reason: "conflict" });
    expect(resolveDraft(null, 10)).toEqual({ use: "persisted", reason: "no_draft" });
  });

  it("DP08 QuotaExceededError shows the storage-full message and keeps the edit pending", async () => {
    const r = repo();
    const q = new AutosaveQueue(() => r, 400);
    const b = createProjectBundle(base);
    q.setBaseVersion(b.project.id, 0);
    const spy = vi.spyOn(r, "writeBundle").mockImplementation(() => {
      throw new StorageQuotaError();
    });
    q.schedule(withPing(b, 9));
    await q.flush();
    const st = q.getState(b.project.id);
    expect(st.kind === "error" && st.message).toBe(new StorageQuotaError().message);
    expect(q.hasPending(b.project.id)).toBe(true);
    spy.mockRestore();
    await q.flush();
    expect(stored(b.project.id)?.settings.spaceAreaPing).toBe(9);
  });

  it("DP09 a delayed write based on version 10 cannot overwrite saved version 11", async () => {
    const b = createProjectBundle(base);
    localStorage.setItem(
      projectKey(b.project.id),
      JSON.stringify({ ...withPing(b, 11), version: 11 }),
    );
    const late = await commitProject({ ...withPing(b, 10), version: 10 }, 10, repo());
    expect(late).toEqual({ status: "stale_rejected", currentVersion: 11 });
    expect(stored(b.project.id)?.version).toBe(11);
    expect(stored(b.project.id)?.settings.spaceAreaPing).toBe(11);
  });

  it("DP10 two writers from version 10: A saves 11, B (base 10, local version 12) is rejected; copy is independent", async () => {
    const b = createProjectBundle(base);
    localStorage.setItem(projectKey(b.project.id), JSON.stringify({ ...b, version: 10 }));
    const tabA = repo();
    const tabB = repo();
    expect(await commitProject(withPing(b, 111), 10, tabA)).toEqual({
      status: "success",
      savedVersion: 11,
    });
    const rb = await commitProject({ ...withPing(b, 222), version: 12 }, 10, tabB);
    expect(rb).toEqual({ status: "stale_rejected", currentVersion: 11 });
    expect(stored(b.project.id)?.settings.spaceAreaPing).toBe(111);
    expect(tabB.getProject(b.project.id)?.version).toBe(11); // "reload latest"
    const copy = duplicateProjectBundle(withPing(b, 222));
    expect(await commitProject({ ...copy, version: 0 }, 0, tabB)).toEqual({
      status: "success",
      savedVersion: 1,
    });
    expect(copy.project.id).not.toBe(b.project.id);
    expect(stored(copy.project.id)?.settings.spaceAreaPing).toBe(222);
    expect(stored(b.project.id)?.settings.spaceAreaPing).toBe(111);
  });
});
