import { beforeEach, describe, expect, it } from "vitest";
import { buildImportPlan, runImport, scanLocalProjects } from "@/lib/localImport";
import {
  createProjectBundle,
  INDEX_KEY,
  KEY_PREFIX,
  LocalStorageProjectRepository,
  projectKey,
  type ProjectBundle,
} from "@/lib/projectStore";
import { FakeCloud } from "./fakeCloud";

// MOCK tests: the cloud is the in-memory FakeCloud. They check the one-time import's own
// rules; the real database's import function is verified separately against the real cloud.

const make = (clinicName: string): ProjectBundle =>
  createProjectBundle({ clinicName, specialtyName: "牙科" });
const snapshot = () => JSON.stringify(Object.entries({ ...localStorage }).sort());

describe("one-time import of local projects (mock cloud)", () => {
  let cloud: FakeCloud;
  let a: ProjectBundle;
  let b: ProjectBundle;

  beforeEach(() => {
    localStorage.clear();
    cloud = new FakeCloud();
    const repo = new LocalStorageProjectRepository(localStorage);
    a = { ...make("甲診所"), version: 4 };
    b = make("乙診所"); // legacy: no version stored
    repo.saveProject(a);
    repo.saveProject(b);
  });

  it("LI01 the preview lists every local project with name, version and validity, and changes nothing", async () => {
    localStorage.setItem(`${KEY_PREFIX}project:broken`, "{not json");
    localStorage.setItem(
      projectKey("11111111-1111-4111-8111-111111111111"),
      JSON.stringify({ schemaVersion: 1, project: { id: "someone-else" }, settings: {} }),
    );
    const before = snapshot();
    const plan = await buildImportPlan(scanLocalProjects(localStorage), cloud);
    expect(plan).toHaveLength(4);
    const byName = (n: string) => plan.find((r) => r.candidate.clinicName === n)!;
    expect(byName("甲診所")).toMatchObject({ status: "ready", candidate: { version: 4 } });
    expect(byName("乙診所")).toMatchObject({ status: "ready", candidate: { version: 0 } });
    const invalid = plan.filter((r) => r.status === "invalid");
    expect(invalid).toHaveLength(2);
    expect(invalid.every((r) => r.candidate.problems.length > 0)).toBe(true);
    expect(snapshot()).toBe(before); // corrupt keys are neither removed nor backed up
    expect(cloud.rows.size).toBe(0);
  });

  it("LI02 a successful import keeps id, version, every child id and the whole content, verifies it, and leaves local storage untouched", async () => {
    a.items = [
      {
        ...({} as ProjectBundle["items"][number]),
        id: "item-1",
        clinicProjectId: a.project.id,
        itemName: "診療椅",
      },
    ];
    localStorage.setItem(projectKey(a.project.id), JSON.stringify(a));
    const before = snapshot();
    const report = await runImport(scanLocalProjects(localStorage), cloud);
    expect(report.complete).toBe(true);
    expect(report.rows.map((r) => r.outcome)).toEqual(["imported_verified", "imported_verified"]);
    expect(cloud.rows.get(a.project.id)).toEqual({ id: a.project.id, bundle: a, version: 4 });
    expect(cloud.rows.get(b.project.id)).toEqual({
      id: b.project.id,
      bundle: { ...b, version: 0 },
      version: 0,
    });
    expect(snapshot()).toBe(before);
    expect(localStorage.getItem(INDEX_KEY)).not.toBeNull();
  });

  it("LI03 importing again inserts nothing twice and reports the projects as already in the cloud", async () => {
    await runImport(scanLocalProjects(localStorage), cloud);
    const stored = JSON.stringify([...cloud.rows]);
    const plan = await buildImportPlan(scanLocalProjects(localStorage), cloud);
    expect(plan.map((r) => r.status)).toEqual(["already_imported", "already_imported"]);
    const again = await runImport(scanLocalProjects(localStorage), cloud);
    expect(again.complete).toBe(true);
    expect(again.rows.map((r) => r.outcome)).toEqual(["already_verified", "already_verified"]);
    expect(JSON.stringify([...cloud.rows])).toBe(stored);
  });

  it("LI04 an id that already exists in the cloud with different content is never overwritten and the import is not reported complete", async () => {
    const cloudCopy = { ...a, version: 9, project: { ...a.project, clinicName: "雲端已改名" } };
    cloud.rows.set(a.project.id, { id: a.project.id, bundle: cloudCopy, version: 9 });
    const report = await runImport(scanLocalProjects(localStorage), cloud);
    expect(report.complete).toBe(false);
    const row = report.rows.find((r) => r.candidate.id === a.project.id)!;
    expect(row.outcome).toBe("id_conflict");
    expect(cloud.rows.get(a.project.id)!.bundle).toEqual(cloudCopy);
    expect(report.rows.find((r) => r.candidate.id === b.project.id)!.outcome).toBe(
      "imported_verified",
    );
  });

  it("LI05 a partial failure is reported per project, and retrying only imports what is still missing", async () => {
    cloud.failImportOnce.add(b.project.id);
    const first = await runImport(scanLocalProjects(localStorage), cloud);
    expect(first.complete).toBe(false);
    expect(first.rows.find((r) => r.candidate.id === a.project.id)!.outcome).toBe(
      "imported_verified",
    );
    expect(first.rows.find((r) => r.candidate.id === b.project.id)!.outcome).toBe("failed");
    expect(cloud.rows.has(b.project.id)).toBe(false);
    const retry = await runImport(scanLocalProjects(localStorage), cloud);
    expect(retry.complete).toBe(true);
    expect(retry.rows.find((r) => r.candidate.id === a.project.id)!.outcome).toBe(
      "already_verified",
    );
    expect(retry.rows.find((r) => r.candidate.id === b.project.id)!.outcome).toBe(
      "imported_verified",
    );
    expect(cloud.rows.size).toBe(2);
  });

  it("LI06 invalid local data is reported, never imported, and blocks 'complete'", async () => {
    localStorage.setItem(`${KEY_PREFIX}project:broken`, "{not json");
    const report = await runImport(scanLocalProjects(localStorage), cloud);
    expect(report.complete).toBe(false);
    expect(report.rows.filter((r) => r.outcome === "invalid")).toHaveLength(1);
    expect(cloud.rows.size).toBe(2);
    expect(localStorage.getItem(`${KEY_PREFIX}project:broken`)).toBe("{not json");
  });

  it("LI07 a read-back that differs from the local project is a verification failure, not a success", async () => {
    cloud.corruptOnRead = (row) =>
      row.id === a.project.id
        ? { ...row, bundle: { ...(row.bundle as ProjectBundle), items: [{ id: "x" }] } }
        : row;
    const report = await runImport(scanLocalProjects(localStorage), cloud);
    expect(report.complete).toBe(false);
    expect(report.rows.find((r) => r.candidate.id === a.project.id)!.outcome).toBe(
      "verify_mismatch",
    );
  });

  it("LI08 an unreachable cloud imports nothing and reports nothing as done", async () => {
    cloud.offline = true;
    await expect(runImport(scanLocalProjects(localStorage), cloud)).rejects.toThrow();
    expect(cloud.rows.size).toBe(0);
  });

  it("LI09 a browser without local projects has nothing to import and writes nothing to the cloud", async () => {
    localStorage.clear();
    expect(scanLocalProjects(localStorage)).toEqual([]);
    const report = await runImport([], cloud);
    expect(report).toEqual({ rows: [], complete: false });
    expect(cloud.rows.size).toBe(0);
  });

  it("LI10 only formal project keys are scanned: index, drafts' conflict backups and corrupt backups are ignored", () => {
    localStorage.setItem(`${KEY_PREFIX}corrupt_backup:project:x:1`, "{}");
    localStorage.setItem(`${KEY_PREFIX}draft_conflict_backup:x:1`, "{}");
    expect(
      scanLocalProjects(localStorage)
        .map((c) => c.id)
        .sort(),
    ).toEqual([a.project.id, b.project.id].sort());
  });
});
