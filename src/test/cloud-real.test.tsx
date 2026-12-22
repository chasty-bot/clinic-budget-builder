import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import "fake-indexeddb/auto";
import { useProjectWorkspaceState } from "@/hooks/use-project-workspace";
import { supabase } from "@/integrations/supabase/client";
import { forgetAccess, loadAccess, supabaseGateway } from "@/lib/cloudGateway";
import { CloudProjectRepository } from "@/lib/cloudProjectRepository";
import { runImport, scanLocalProjects } from "@/lib/localImport";
import {
  commitProject,
  createProjectBundle,
  deleteProjectLocked,
  duplicateProjectBundle,
  LocalStorageProjectRepository,
  setProjectRepository,
  type ProjectBundle,
} from "@/lib/projectStore";

/**
 * REAL CLOUD tests: the app's own repository, autosave queue, workspace and import code run
 * against the real cloud database with a real signed-in account. Skipped unless
 * CLOUD_SESSION_FILE names a session file of an account on the access list. Two repository
 * instances stand for two devices. Every project created here is deleted again by its own id.
 */
const sessionFile = process.env["CLOUD_SESSION_FILE"];
const make = (name: string): ProjectBundle =>
  createProjectBundle({ clinicName: name, specialtyName: "牙科" });
const ping = (b: ProjectBundle, v: number): ProjectBundle => ({
  ...b,
  settings: { ...b.settings, spaceAreaPing: v },
});

describe.skipIf(!sessionFile)("REAL cloud: app code against the real database", () => {
  const deviceA = new CloudProjectRepository(supabaseGateway);
  const deviceB = new CloudProjectRepository(supabaseGateway);
  const created: string[] = [];
  let isAdmin = false;

  beforeAll(async () => {
    const s = JSON.parse(readFileSync(sessionFile!, "utf8")) as {
      session: { access_token: string; refresh_token: string };
    };
    const { error } = await supabase.auth.setSession(s.session);
    expect(error).toBeNull();
    forgetAccess();
    const access = await loadAccess();
    expect(access?.authorized).toBe(true);
    isAdmin = access?.isAdmin === true;
  });

  afterAll(async () => {
    await deviceA.refreshAll();
    for (const id of created) if (deviceA.getProject(id)) await deleteProjectLocked(id, deviceA);
    await deviceA.refreshAll();
    expect(created.filter((id) => deviceA.getProject(id))).toEqual([]);
    setProjectRepository(null);
  });

  it("RC01 a project created on A is listed and read identically on B", async () => {
    const b = make("REAL 跨裝置診所");
    created.push(b.project.id);
    expect(await commitProject(b, 0, deviceA)).toEqual({ status: "success", savedVersion: 1 });
    await deviceB.refreshAll();
    expect(deviceB.listProjects().some((p) => p.id === b.project.id)).toBe(true);
    expect(deviceB.getProject(b.project.id)).toEqual({ ...b, version: 1 });
  });

  it("RC02 A saves an edit; B reads the latest after refreshing", async () => {
    const id = created[0]!;
    const cur = deviceA.getProject(id)!;
    expect((await commitProject(ping(cur, 33), 1, deviceA)).status).toBe("success");
    await deviceB.refreshProject(id);
    expect(deviceB.getProject(id)?.settings.spaceAreaPing).toBe(33);
    expect(deviceB.getProject(id)?.version).toBe(2);
  });

  it("RC03 A and B save from the same version at the same time: one succeeds, the other is a stale conflict", async () => {
    const id = created[0]!;
    const base = deviceB.getProject(id)!;
    const [ra, rb] = await Promise.all([
      commitProject(ping(base, 101), 2, deviceA),
      commitProject(ping(base, 202), 2, deviceB),
    ]);
    expect([ra.status, rb.status].sort()).toEqual(["stale_rejected", "success"]);
    const fresh = new CloudProjectRepository(supabaseGateway);
    await fresh.refreshProject(id);
    expect(fresh.getProject(id)?.version).toBe(3);
    expect(fresh.getProject(id)?.settings.spaceAreaPing).toBe(ra.status === "success" ? 101 : 202);
  });

  it("RC04 the workspace autosaves to the real cloud, detects another device's save as a conflict, and reload-latest shows the cloud version", async () => {
    const id = created[0]!;
    setProjectRepository(deviceA);
    const { result, unmount } = renderHook(() => useProjectWorkspaceState(id));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    act(() => result.current.workspace!.update((x) => ping(x, 44)));
    await waitFor(() => expect(result.current.workspace?.saveStatus).toBe("saved"), {
      timeout: 10_000,
    });
    await deviceB.refreshProject(id);
    expect(deviceB.getProject(id)?.settings.spaceAreaPing).toBe(44);
    const v = deviceB.getProject(id)!.version!;

    expect((await commitProject(ping(deviceB.getProject(id)!, 55), v, deviceB)).status).toBe(
      "success",
    );
    act(() => result.current.workspace!.update((x) => ping(x, 66)));
    await waitFor(() => expect(result.current.workspace?.saveStatus).toBe("conflict"), {
      timeout: 10_000,
    });
    await deviceB.refreshProject(id);
    expect(deviceB.getProject(id)?.settings.spaceAreaPing).toBe(55); // not overwritten
    await act(async () => result.current.workspace!.reloadLatest());
    await waitFor(() => expect(result.current.workspace?.bundle.settings.spaceAreaPing).toBe(55), {
      timeout: 10_000,
    });
    expect(result.current.workspace?.saveStatus).toBe("saved");
    unmount();
  }, 40_000);

  it("RC05 duplicate and status change persist; delete needs the current version and is then gone on the other device", async () => {
    const id = created[0]!;
    await deviceA.refreshProject(id);
    const src = deviceA.getProject(id)!;
    const copy = duplicateProjectBundle(src);
    created.push(copy.project.id);
    expect((await commitProject({ ...copy, version: 0 }, 0, deviceA)).status).toBe("success");
    expect(
      (
        await commitProject(
          { ...src, project: { ...src.project, status: "archived" } },
          src.version!,
          deviceA,
        )
      ).status,
    ).toBe("success");
    await deviceB.refreshAll();
    expect(deviceB.getProject(id)?.project.status).toBe("archived");
    expect(deviceB.getProject(copy.project.id)?.settings.spaceAreaPing).toBe(55);

    // B holds the latest; A's copy of the duplicate becomes old once B edits it.
    const dup = deviceB.getProject(copy.project.id)!;
    await deviceA.refreshProject(copy.project.id);
    expect((await commitProject(ping(dup, 1), dup.version!, deviceB)).status).toBe("success");
    expect((await deleteProjectLocked(copy.project.id, deviceA)).status).toBe("stale_rejected");
    await deviceA.refreshProject(copy.project.id);
    expect((await deleteProjectLocked(copy.project.id, deviceA)).status).toBe("success");
    await deviceB.refreshAll();
    expect(deviceB.getProject(copy.project.id)).toBeNull();
  }, 30_000);

  it("RC06 (admin only) local projects are imported with id, version and content kept, verified by reading back, never duplicated, and local storage is untouched", async (ctx) => {
    if (!isAdmin) return ctx.skip();
    // Only the app's own keys: the sign-in session lives in the same storage.
    for (const k of Object.keys({ ...localStorage }))
      if (k.startsWith("clinic_builder:")) localStorage.removeItem(k);
    const snapshot = () =>
      JSON.stringify(
        Object.entries({ ...localStorage })
          .filter(([k]) => k.startsWith("clinic_builder:"))
          .sort(),
      );
    const local = new LocalStorageProjectRepository(localStorage);
    const one = { ...ping(make("REAL 匯入診所甲"), 9), version: 6 };
    const two = make("REAL 匯入診所乙");
    created.push(one.project.id, two.project.id);
    local.saveProject(one);
    local.saveProject(two);
    const before = snapshot();

    const first = await runImport(scanLocalProjects(localStorage), supabaseGateway);
    expect(first.complete).toBe(true);
    expect(first.rows.map((r) => r.outcome)).toEqual(["imported_verified", "imported_verified"]);
    await deviceB.refreshAll();
    expect(deviceB.getProject(one.project.id)).toEqual(one);
    expect(deviceB.getProject(two.project.id)?.version).toBe(0);

    const again = await runImport(scanLocalProjects(localStorage), supabaseGateway);
    expect(again.complete).toBe(true);
    expect(again.rows.map((r) => r.outcome)).toEqual(["already_verified", "already_verified"]);

    // The cloud copy is edited; importing again must report a conflict and not overwrite it.
    expect((await commitProject(ping(one, 10), 6, deviceB)).status).toBe("success");
    const third = await runImport(scanLocalProjects(localStorage), supabaseGateway);
    expect(third.complete).toBe(false);
    expect(third.rows.find((r) => r.candidate.id === one.project.id)?.outcome).toBe("id_conflict");
    await deviceB.refreshProject(one.project.id);
    expect(deviceB.getProject(one.project.id)?.settings.spaceAreaPing).toBe(10);
    expect(snapshot()).toBe(before);
  }, 40_000);
});
