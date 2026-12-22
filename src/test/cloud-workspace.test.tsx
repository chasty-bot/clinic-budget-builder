import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import "fake-indexeddb/auto";
import { useProjectWorkspaceState } from "@/hooks/use-project-workspace";
import { getAutosaveQueue } from "@/lib/autosave";
import { CloudProjectRepository } from "@/lib/cloudProjectRepository";
import { getDraft, putDraft, resetDraftDbForTests } from "@/lib/projectDraftStore";
import {
  commitProject,
  createProjectBundle,
  KEY_PREFIX,
  setProjectRepository,
  type ProjectBundle,
} from "@/lib/projectStore";
import { FakeCloud } from "./fakeCloud";

// MOCK tests: the cloud is the in-memory FakeCloud; the workspace, autosave queue and the
// IndexedDB draft layer are the real ones.

const make = () => createProjectBundle({ clinicName: "雲端診所", specialtyName: "牙科" });
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};
const ping = (b: ProjectBundle, v: number): ProjectBundle => ({
  ...b,
  settings: { ...b.settings, spaceAreaPing: v },
});
const cloudPing = (cloud: FakeCloud, id: string) =>
  (cloud.rows.get(id)!.bundle as ProjectBundle).settings.spaceAreaPing;
const backups = () =>
  Object.keys({ ...localStorage }).filter((k) =>
    k.startsWith(`${KEY_PREFIX}draft_conflict_backup:`),
  );

describe("workspace on the cloud repository (mock cloud)", () => {
  let cloud: FakeCloud;
  let device: CloudProjectRepository;
  let other: CloudProjectRepository;

  beforeEach(() => {
    localStorage.clear();
    globalThis.indexedDB = new IDBFactory();
    resetDraftDbForTests();
    cloud = new FakeCloud();
    device = new CloudProjectRepository(cloud);
    other = new CloudProjectRepository(cloud);
    setProjectRepository(device);
  });
  afterEach(() => setProjectRepository(null));

  const open = async (id: string) => {
    const view = renderHook(() => useProjectWorkspaceState(id));
    await waitFor(() => expect(view.result.current.status).not.toBe("loading"));
    return view;
  };

  it("CW01 opening a project always shows the cloud's latest version, even when an older copy was fetched before", async () => {
    const b = make();
    await commitProject(b, 0, device);
    await commitProject(ping(b, 55), 1, other); // another device saves version 2
    expect(device.getProject(b.project.id)?.version).toBe(1); // stale fetched copy
    const { result } = await open(b.project.id);
    expect(result.current.workspace?.bundle.settings.spaceAreaPing).toBe(55);
    expect(getAutosaveQueue().getBaseVersion(b.project.id)).toBe(2);
  });

  it("CW02 an edit is autosaved to the cloud on top of the latest version", async () => {
    const b = make();
    await commitProject(b, 0, device);
    const { result } = await open(b.project.id);
    act(() => result.current.workspace!.update((x) => ping(x, 12)));
    await waitFor(() => expect(result.current.workspace?.saveStatus).toBe("saved"));
    expect(cloudPing(cloud, b.project.id)).toBe(12);
    expect(cloud.rows.get(b.project.id)!.version).toBe(2);
  });

  it("CW03 a conflict with another device: reload latest discards the local edit and shows the cloud version", async () => {
    const b = make();
    await commitProject(b, 0, device);
    const { result } = await open(b.project.id);
    await commitProject(ping(b, 70), 1, other);
    act(() => result.current.workspace!.update((x) => ping(x, 30)));
    await waitFor(() => expect(result.current.workspace?.saveStatus).toBe("conflict"));
    expect(cloudPing(cloud, b.project.id)).toBe(70); // not overwritten
    await act(async () => result.current.workspace!.reloadLatest());
    await waitFor(() => expect(result.current.workspace?.bundle.settings.spaceAreaPing).toBe(70));
    expect(result.current.workspace?.saveStatus).toBe("saved");
    act(() => result.current.workspace!.update((x) => ping(x, 71)));
    await waitFor(() => expect(cloudPing(cloud, b.project.id)).toBe(71));
    expect(cloud.rows.get(b.project.id)!.version).toBe(3);
  });

  it("CW04 a conflict with another device: save as copy stores the local edit as a new cloud project and leaves the original as the other device saved it", async () => {
    const b = make();
    await commitProject(b, 0, device);
    const { result } = await open(b.project.id);
    await commitProject(ping(b, 70), 1, other);
    act(() => result.current.workspace!.update((x) => ping(x, 30)));
    await waitFor(() => expect(result.current.workspace?.saveStatus).toBe("conflict"));
    let copyId: string | null = null;
    await act(async () => {
      copyId = await result.current.workspace!.saveAsCopy();
    });
    expect(copyId).not.toBeNull();
    expect(cloud.rows.size).toBe(2);
    expect(cloudPing(cloud, copyId!)).toBe(30);
    expect(cloudPing(cloud, b.project.id)).toBe(70);
  });

  it("CW05 while offline the edit is shown as failed, kept pending and kept as a local draft; retry after reconnecting saves it", async () => {
    const b = make();
    await commitProject(b, 0, device);
    const { result } = await open(b.project.id);
    cloud.offline = true;
    act(() => result.current.workspace!.update((x) => ping(x, 9)));
    await waitFor(() => expect(result.current.workspace?.saveStatus).toBe("error"));
    expect(cloudPing(cloud, b.project.id)).toBeNull();
    await waitFor(async () =>
      expect(
        ((await getDraft(b.project.id)) as { bundle: ProjectBundle }).bundle.settings.spaceAreaPing,
      ).toBe(9),
    );
    cloud.offline = false;
    act(() => result.current.workspace!.retrySave());
    await waitFor(() => expect(result.current.workspace?.saveStatus).toBe("saved"));
    expect(cloudPing(cloud, b.project.id)).toBe(9);
  });

  it("CW06 a local draft based on the cloud's current version is recovered and saved", async () => {
    const b = make();
    await commitProject(b, 0, device);
    await putDraft({
      projectId: b.project.id,
      baseVersion: 1,
      draftVersion: 2,
      revision: 5,
      syncedToMain: false,
      bundle: ping(b, 21),
      savedAt: new Date().toISOString(),
    });
    const { result } = await open(b.project.id);
    await waitFor(() => expect(result.current.workspace?.bundle.settings.spaceAreaPing).toBe(21));
    await waitFor(() => expect(cloudPing(cloud, b.project.id)).toBe(21));
  });

  it("CW07 an unsynced local draft is never applied over a newer cloud version: it is set aside with a notice", async () => {
    const b = make();
    await commitProject(b, 0, device);
    await putDraft({
      projectId: b.project.id,
      baseVersion: 1,
      draftVersion: 2,
      revision: 5,
      syncedToMain: false,
      bundle: ping(b, 21),
      savedAt: new Date().toISOString(),
    });
    await commitProject(ping(b, 80), 1, other); // the cloud moved to version 2 from another device
    const { result } = await open(b.project.id);
    await waitFor(() => expect(result.current.notices.join()).toContain("尚未同步的本機草稿"));
    expect(result.current.workspace?.bundle.settings.spaceAreaPing).toBe(80);
    expect(cloudPing(cloud, b.project.id)).toBe(80);
    expect(cloud.rows.get(b.project.id)!.version).toBe(2);
    expect(backups()).toHaveLength(1);
    expect(JSON.parse(localStorage.getItem(backups()[0]!)!).bundle.settings.spaceAreaPing).toBe(21);
    await waitFor(async () => expect(await getDraft(b.project.id)).toBeNull());
  });

  it("CW08 a draft whose content already equals the cloud version is not treated as a conflict", async () => {
    const b = make();
    await commitProject(b, 0, device);
    await commitProject(ping(b, 21), 1, device);
    await putDraft({
      projectId: b.project.id,
      baseVersion: 1,
      draftVersion: 2,
      revision: 5,
      syncedToMain: false, // the save succeeded but the draft was never marked
      bundle: ping(b, 21),
      savedAt: new Date().toISOString(),
    });
    const { result } = await open(b.project.id);
    expect(result.current.workspace?.bundle.settings.spaceAreaPing).toBe(21);
    await act(async () => {
      await getDraft(b.project.id);
    });
    expect(result.current.notices).toEqual([]);
    expect(backups()).toHaveLength(0);
  });

  it("CW09 an unreachable cloud shows an error state, not 'project not found' and not this browser's data", async () => {
    const b = make();
    await commitProject(b, 0, other);
    cloud.offline = true;
    const { result } = await open(b.project.id);
    expect(result.current.status).toBe("error");
    expect(result.current.workspace).toBeNull();
  });

  it("CW10 a project deleted on another device opens as missing", async () => {
    const b = make();
    await commitProject(b, 0, device);
    await other.refreshAll();
    await other.remove(b.project.id, 1);
    const { result } = await open(b.project.id);
    expect(result.current.status).toBe("missing");
  });

  it("CW11 reload success fetches first, then clears the old pending edit and draft and shows that exact cloud bundle", async () => {
    const b = make();
    await commitProject(b, 0, device);
    const { result } = await open(b.project.id);
    await commitProject(ping(b, 70), 1, other);
    act(() => result.current.workspace!.update((x) => ping(x, 30)));
    await waitFor(() => expect(result.current.workspace?.saveStatus).toBe("conflict"));
    await waitFor(async () =>
      expect(
        ((await getDraft(b.project.id)) as { bundle: ProjectBundle }).bundle.settings.spaceAreaPing,
      ).toBe(30),
    );

    const pendingFetch = deferred<Awaited<ReturnType<FakeCloud["fetchOne"]>>>();
    const originalFetch = cloud.fetchOne.bind(cloud);
    const fetchSpy = vi.spyOn(cloud, "fetchOne").mockReturnValue(pendingFetch.promise);
    let reload!: Promise<void>;
    act(() => {
      reload = result.current.workspace!.reloadLatest();
    });

    expect(getAutosaveQueue().getPending(b.project.id)?.settings.spaceAreaPing).toBe(30);
    expect(getAutosaveQueue().getBaseVersion(b.project.id)).toBe(1);
    expect(result.current.workspace?.saveStatus).toBe("conflict");
    expect(
      ((await getDraft(b.project.id)) as { bundle: ProjectBundle }).bundle.settings.spaceAreaPing,
    ).toBe(30);

    await act(async () => {
      pendingFetch.resolve(await originalFetch(b.project.id));
      await reload;
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(result.current.workspace?.bundle.settings.spaceAreaPing).toBe(70);
    expect(result.current.workspace?.bundle.version).toBe(2);
    expect(result.current.workspace?.saveStatus).toBe("saved");
    expect(getAutosaveQueue().getPending(b.project.id)).toBeNull();
    expect(getAutosaveQueue().getBaseVersion(b.project.id)).toBe(2);
    expect(await getDraft(b.project.id)).toBeNull();
  });

  it("CW12 a refresh failure preserves the pending bundle, base version, conflict state and IndexedDB draft", async () => {
    const b = make();
    await commitProject(b, 0, device);
    const { result } = await open(b.project.id);
    await commitProject(ping(b, 70), 1, other);
    act(() => result.current.workspace!.update((x) => ping(x, 30)));
    await waitFor(() => expect(result.current.workspace?.saveStatus).toBe("conflict"));
    await waitFor(async () =>
      expect(
        ((await getDraft(b.project.id)) as { bundle: ProjectBundle }).bundle.settings.spaceAreaPing,
      ).toBe(30),
    );
    const saveError = result.current.workspace!.saveError;
    cloud.offline = true;

    await act(async () => result.current.workspace!.reloadLatest());
    expect(result.current.workspace?.bundle.settings.spaceAreaPing).toBe(30);
    expect(result.current.workspace?.saveStatus).toBe("conflict");
    expect(result.current.workspace?.saveError).toBe(saveError);
    expect(getAutosaveQueue().getPending(b.project.id)?.settings.spaceAreaPing).toBe(30);
    expect(getAutosaveQueue().getBaseVersion(b.project.id)).toBe(1);
    expect(
      ((await getDraft(b.project.id)) as { bundle: ProjectBundle }).bundle.settings.spaceAreaPing,
    ).toBe(30);
    expect(result.current.notices.join()).toContain("重新載入最新版本失敗");
  });

  it("CW13 a successful fetch with no usable project still preserves all local unsaved data", async () => {
    const b = make();
    await commitProject(b, 0, device);
    const { result } = await open(b.project.id);
    await other.remove(b.project.id, 1);
    cloud.offline = true;
    act(() => result.current.workspace!.update((x) => ping(x, 11)));
    await waitFor(() => expect(result.current.workspace?.saveStatus).toBe("error"));
    await waitFor(async () => expect(await getDraft(b.project.id)).not.toBeNull());
    cloud.offline = false;

    await act(async () => result.current.workspace!.reloadLatest());
    expect(result.current.workspace?.bundle.settings.spaceAreaPing).toBe(11);
    expect(result.current.workspace?.saveStatus).toBe("error");
    expect(getAutosaveQueue().getPending(b.project.id)?.settings.spaceAreaPing).toBe(11);
    expect(getAutosaveQueue().getBaseVersion(b.project.id)).toBe(1);
    expect(
      ((await getDraft(b.project.id)) as { bundle: ProjectBundle }).bundle.settings.spaceAreaPing,
    ).toBe(11);
    expect(result.current.notices.join()).toContain("重新載入最新版本失敗");
  });

  it("CW14 an edit made while refresh is waiting is kept with its draft instead of being discarded", async () => {
    const b = make();
    await commitProject(b, 0, device);
    const { result } = await open(b.project.id);
    await commitProject(ping(b, 70), 1, other);
    act(() => result.current.workspace!.update((x) => ping(x, 30)));
    await waitFor(() => expect(result.current.workspace?.saveStatus).toBe("conflict"));
    await waitFor(async () => expect(await getDraft(b.project.id)).not.toBeNull());

    const pendingFetch = deferred<Awaited<ReturnType<FakeCloud["fetchOne"]>>>();
    const originalFetch = cloud.fetchOne.bind(cloud);
    vi.spyOn(cloud, "fetchOne").mockReturnValue(pendingFetch.promise);
    let reload!: Promise<void>;
    act(() => {
      reload = result.current.workspace!.reloadLatest();
    });
    act(() => result.current.workspace!.update((x) => ping(x, 31)));
    await waitFor(async () =>
      expect(
        ((await getDraft(b.project.id)) as { bundle: ProjectBundle }).bundle.settings.spaceAreaPing,
      ).toBe(31),
    );

    await act(async () => {
      pendingFetch.resolve(await originalFetch(b.project.id));
      await reload;
    });
    expect(result.current.workspace?.bundle.settings.spaceAreaPing).toBe(31);
    expect(result.current.workspace?.saveStatus).toBe("conflict");
    expect(getAutosaveQueue().getPending(b.project.id)?.settings.spaceAreaPing).toBe(31);
    expect(getAutosaveQueue().getBaseVersion(b.project.id)).toBe(1);
    expect(
      ((await getDraft(b.project.id)) as { bundle: ProjectBundle }).bundle.settings.spaceAreaPing,
    ).toBe(31);
    expect(result.current.notices.join()).toContain("重新載入最新版本已取消");
    expect(cloudPing(cloud, b.project.id)).toBe(70);
  });

  it("CW15 repeated triggers share one in-flight refresh instead of starting competing reloads", async () => {
    const b = make();
    await commitProject(b, 0, device);
    const { result } = await open(b.project.id);
    await commitProject(ping(b, 72), 1, other);
    const pendingFetch = deferred<Awaited<ReturnType<FakeCloud["fetchOne"]>>>();
    const originalFetch = cloud.fetchOne.bind(cloud);
    const fetchSpy = vi.spyOn(cloud, "fetchOne").mockReturnValue(pendingFetch.promise);

    const first = result.current.workspace!.reloadLatest();
    const second = result.current.workspace!.reloadLatest();
    expect(second).toBe(first);
    await act(async () => {
      pendingFetch.resolve(await originalFetch(b.project.id));
      await Promise.all([first, second]);
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(result.current.workspace?.bundle.settings.spaceAreaPing).toBe(72);
    expect(result.current.workspace?.bundle.version).toBe(2);
  });

  it("CW16 retry after a failed reload clears the old pending edit and draft only after the second fetch succeeds", async () => {
    const b = make();
    await commitProject(b, 0, device);
    const { result } = await open(b.project.id);
    cloud.offline = true;
    act(() => result.current.workspace!.update((x) => ping(x, 9)));
    await waitFor(() => expect(result.current.workspace?.saveStatus).toBe("error"));
    await waitFor(async () => expect(await getDraft(b.project.id)).not.toBeNull());
    await act(async () => result.current.workspace!.reloadLatest());
    expect(getAutosaveQueue().getPending(b.project.id)).not.toBeNull();
    expect(await getDraft(b.project.id)).not.toBeNull();

    cloud.offline = false;
    await commitProject(ping(b, 80), 1, other);
    await act(async () => result.current.workspace!.reloadLatest());
    expect(result.current.workspace?.bundle.settings.spaceAreaPing).toBe(80);
    expect(result.current.workspace?.bundle.version).toBe(2);
    expect(result.current.workspace?.saveStatus).toBe("saved");
    expect(getAutosaveQueue().getPending(b.project.id)).toBeNull();
    expect(getAutosaveQueue().getBaseVersion(b.project.id)).toBe(2);
    expect(await getDraft(b.project.id)).toBeNull();
    expect(result.current.notices.join()).not.toContain("重新載入最新版本失敗");
  });
});
