import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AutosaveQueue } from "@/lib/autosave";
import { CloudProjectRepository } from "@/lib/cloudProjectRepository";
import {
  CloudAccessError,
  commitErrorMessage,
  commitProject,
  createProjectBundle,
  deleteProjectLocked,
  duplicateProjectBundle,
  getProjectRepository,
  INDEX_KEY,
  projectKey,
  setProjectRepository,
  type ProjectBundle,
} from "@/lib/projectStore";
import { FakeCloud } from "./fakeCloud";

// MOCK tests: the cloud is the in-memory FakeCloud. They check the app's side of cloud sync
// (version handling, pending edits, no local-storage mixing). The real database and its access
// rules are verified separately against the real cloud.

const make = (clinicName = "雲端診所"): ProjectBundle =>
  createProjectBundle({ clinicName, specialtyName: "牙科" });
const ping = (b: ProjectBundle, v: number): ProjectBundle => ({
  ...b,
  settings: { ...b.settings, spaceAreaPing: v },
});

describe("cloud repository (mock cloud)", () => {
  let cloud: FakeCloud;
  let deviceA: CloudProjectRepository;
  let deviceB: CloudProjectRepository;

  beforeEach(() => {
    localStorage.clear();
    cloud = new FakeCloud();
    deviceA = new CloudProjectRepository(cloud);
    deviceB = new CloudProjectRepository(cloud);
  });
  afterEach(() => setProjectRepository(null));

  it("CR01 a project created on one device is read on another with the same content and version", async () => {
    const b = make();
    expect(await commitProject(b, 0, deviceA)).toEqual({ status: "success", savedVersion: 1 });
    await deviceB.refreshAll();
    expect(deviceB.listProjects().map((p) => p.id)).toEqual([b.project.id]);
    expect(deviceB.getProject(b.project.id)).toEqual({ ...b, version: 1 });
  });

  it("CR02 an edit saved on A is what B reads after refreshing", async () => {
    const b = make();
    await commitProject(b, 0, deviceA);
    await deviceB.refreshProject(b.project.id);
    await commitProject(ping(b, 42), 1, deviceA);
    expect(deviceB.getProject(b.project.id)?.settings.spaceAreaPing).toBeNull(); // not refreshed yet
    await deviceB.refreshProject(b.project.id);
    expect(deviceB.getProject(b.project.id)?.settings.spaceAreaPing).toBe(42);
    expect(deviceB.getProject(b.project.id)?.version).toBe(2);
  });

  it("CR03 two devices saving from the same base version: only the first wins, the second is a stale conflict and nothing is overwritten", async () => {
    const b = make();
    await commitProject(b, 0, deviceA);
    await deviceB.refreshProject(b.project.id);
    const first = await commitProject(ping(b, 10), 1, deviceA);
    const second = await commitProject(ping(b, 20), 1, deviceB);
    expect(first).toEqual({ status: "success", savedVersion: 2 });
    expect(second).toEqual({ status: "stale_rejected", currentVersion: 2 });
    expect((cloud.rows.get(b.project.id)!.bundle as ProjectBundle).settings.spaceAreaPing).toBe(10);
    expect(commitErrorMessage(second as never)).toContain("其他分頁或裝置已儲存較新版本");
  });

  it("CR04 a new project (base 0) never replaces an existing id, and an edit of a deleted project is refused", async () => {
    const b = make();
    await commitProject(b, 0, deviceA);
    expect(await commitProject(ping(b, 9), 0, deviceB)).toEqual({
      status: "stale_rejected",
      currentVersion: 1,
    });
    await deviceA.refreshProject(b.project.id);
    expect(await deleteProjectLocked(b.project.id, deviceA)).toEqual({
      status: "success",
      savedVersion: 0,
    });
    expect(await commitProject(ping(b, 9), 1, deviceB)).toEqual({
      status: "stale_rejected",
      currentVersion: null,
    });
    expect(cloud.rows.size).toBe(0);
  });

  it("CR05 delete carries the version last read and is refused when the project changed meanwhile", async () => {
    const b = make();
    await commitProject(b, 0, deviceA);
    await deviceB.refreshAll();
    await commitProject(ping(b, 5), 1, deviceA);
    expect(await deleteProjectLocked(b.project.id, deviceB)).toEqual({
      status: "stale_rejected",
      currentVersion: 2,
    });
    expect(cloud.rows.has(b.project.id)).toBe(true);
    await deviceB.refreshAll();
    expect((await deleteProjectLocked(b.project.id, deviceB)).status).toBe("success");
    await deviceA.refreshAll();
    expect(deviceA.listProjects()).toEqual([]);
  });

  it("CR06 create, duplicate, status change and delete all persist in the cloud", async () => {
    const b = make("原診所");
    await commitProject(b, 0, deviceA);
    const copy = duplicateProjectBundle(deviceA.getProject(b.project.id)!);
    await commitProject({ ...copy, version: 0 }, 0, deviceA);
    const cur = deviceA.getProject(b.project.id)!;
    await commitProject({ ...cur, project: { ...cur.project, status: "archived" } }, 1, deviceA);
    await deviceB.refreshAll();
    expect(deviceB.listProjects()).toHaveLength(2);
    expect(deviceB.getProject(b.project.id)?.project.status).toBe("archived");
    expect(deviceB.getProject(copy.project.id)?.project.projectName).toBe("原診所（複本）");
    await deleteProjectLocked(copy.project.id, deviceB);
    await deviceA.refreshAll();
    expect(deviceA.listProjects().map((p) => p.id)).toEqual([b.project.id]);
  });

  it("CR07 browser storage is never read into the cloud list and never written by cloud saves", async () => {
    const local = make("只在本機");
    localStorage.setItem(projectKey(local.project.id), JSON.stringify(local));
    const before = JSON.stringify({ ...localStorage });
    const b = make();
    await commitProject(b, 0, deviceA);
    await deviceA.refreshAll();
    expect(deviceA.listProjects().map((p) => p.id)).toEqual([b.project.id]);
    expect(deviceA.getProject(local.project.id)).toBeNull();
    expect(JSON.stringify({ ...localStorage })).toBe(before);
    expect(localStorage.getItem(INDEX_KEY)).toBeNull();
    expect(cloud.rows.has(local.project.id)).toBe(false);
  });

  it("CR08 a device with empty browser storage changes nothing in the cloud by opening the list", async () => {
    await commitProject(make(), 0, deviceA);
    const commits = cloud.commits;
    await deviceB.refreshAll();
    expect(cloud.commits).toBe(commits);
    expect(cloud.rows.size).toBe(1);
    expect(deviceB.listProjects()).toHaveLength(1);
  });

  it("CR09 an unreachable cloud and a revoked account are errors, never an empty list or a success", async () => {
    const b = make();
    await commitProject(b, 0, deviceA);
    cloud.offline = true;
    await expect(deviceA.refreshAll()).rejects.toThrow();
    expect(deviceA.getProject(b.project.id)).not.toBeNull(); // the last fetched copy is kept
    const offline = await commitProject(ping(b, 1), 1, deviceA);
    expect(offline.status).toBe("error");
    cloud.offline = false;
    cloud.authorized = false;
    const lost = vi.fn();
    window.addEventListener("clinic-builder:access-lost", lost);
    const revoked = await commitProject(ping(b, 1), 1, deviceA);
    window.removeEventListener("clinic-builder:access-lost", lost);
    expect(revoked.status).toBe("error");
    expect(commitErrorMessage(revoked as never)).toBe(new CloudAccessError().message);
    expect(lost).toHaveBeenCalled();
    expect(
      (cloud.rows.get(b.project.id)!.bundle as ProjectBundle).settings.spaceAreaPing,
    ).toBeNull();
  });

  it("CR10 a cloud row that is not a valid project is skipped with a notice and left untouched", async () => {
    const b = make();
    await commitProject(b, 0, deviceA);
    const badId = crypto.randomUUID();
    cloud.rows.set(badId, { id: badId, bundle: { schemaVersion: 99 }, version: 1 });
    await deviceB.refreshAll();
    expect(deviceB.listProjects().map((p) => p.id)).toEqual([b.project.id]);
    expect(deviceB.takeRecoveryNotices()).toHaveLength(1);
    expect(cloud.rows.has(badId)).toBe(true);
  });

  it("CR11 direct unlocked writes do not exist on the cloud repository", () => {
    expect(() => deviceA.saveProject()).toThrow();
    expect(() => deviceA.deleteProject()).toThrow();
  });

  it("CR12 the app's formal repository is whatever was installed after sign-in", () => {
    setProjectRepository(deviceA);
    expect(getProjectRepository()).toBe(deviceA);
  });
});

describe("autosave queue on the cloud repository (mock cloud)", () => {
  let cloud: FakeCloud;
  let repo: CloudProjectRepository;
  let queue: AutosaveQueue;

  beforeEach(() => {
    vi.useFakeTimers();
    cloud = new FakeCloud();
    repo = new CloudProjectRepository(cloud);
    queue = new AutosaveQueue(() => repo, 400);
  });
  afterEach(() => vi.useRealTimers());

  const settle = async (ms = 400) => {
    await vi.advanceTimersByTimeAsync(ms);
  };
  const seeded = async () => {
    const b = make();
    await commitProject(b, 0, repo);
    queue.setBaseVersion(b.project.id, 1);
    return b;
  };

  it("CQ01 edits are debounced: several edits inside 400ms become one cloud save of the last one", async () => {
    const b = await seeded();
    const before = cloud.commits;
    queue.schedule(ping(b, 1));
    await settle(200);
    queue.schedule(ping(b, 2));
    await settle(200);
    expect(cloud.commits).toBe(before);
    expect(queue.getState(b.project.id).kind).toBe("saving");
    await settle(400);
    expect(cloud.commits).toBe(before + 1);
    expect(queue.getState(b.project.id).kind).toBe("saved");
    expect((cloud.rows.get(b.project.id)!.bundle as ProjectBundle).settings.spaceAreaPing).toBe(2);
    expect(queue.getBaseVersion(b.project.id)).toBe(2);
  });

  it("CQ02 a save that fails while offline keeps the edit pending and is never shown as saved; retry after reconnecting saves it", async () => {
    const b = await seeded();
    cloud.offline = true;
    queue.schedule(ping(b, 7));
    await settle();
    expect(queue.getState(b.project.id).kind).toBe("error");
    expect(queue.getPending(b.project.id)?.settings.spaceAreaPing).toBe(7);
    expect(queue.unsavedProjectIds()).toEqual([b.project.id]);
    cloud.offline = false;
    await queue.flush();
    expect(queue.getState(b.project.id).kind).toBe("saved");
    expect(queue.hasPending()).toBe(false);
    expect((cloud.rows.get(b.project.id)!.bundle as ProjectBundle).settings.spaceAreaPing).toBe(7);
  });

  it("CQ03 a conflict with another device is not retried automatically and the local edit stays pending", async () => {
    const b = await seeded();
    const other = new CloudProjectRepository(cloud);
    await commitProject(ping(b, 100), 1, other); // another device saves version 2
    queue.schedule(ping(b, 8));
    await settle();
    expect(queue.getState(b.project.id).kind).toBe("conflict");
    const commits = cloud.commits;
    queue.schedule(ping(b, 9));
    await settle(2000);
    await queue.flush();
    expect(cloud.commits).toBe(commits); // never retried by itself
    expect(queue.getPending(b.project.id)?.settings.spaceAreaPing).toBe(9);
    expect((cloud.rows.get(b.project.id)!.bundle as ProjectBundle).settings.spaceAreaPing).toBe(
      100,
    );
  });
});
