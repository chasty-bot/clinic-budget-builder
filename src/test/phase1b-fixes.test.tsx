import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import {
  createProjectBundle,
  getProjectRepository,
  LocalStorageProjectRepository,
} from "@/lib/projectStore";
import {
  nonNegative,
  nonNegativeInteger,
  requiredText,
  validateProjectForm,
} from "@/lib/validation";
import { AUTOSAVE_DELAY_MS, useProjectWorkspaceState } from "@/hooks/use-project-workspace";

const base = { projectName: "P", clinicName: "C", specialtyName: "牙科" };

describe("basic info validation", () => {
  it("1. negative floor area is rejected", () => {
    expect(nonNegative(-1, "預計坪數")).toBe("預計坪數不得小於 0。");
  });
  it("2. negative exam rooms is rejected", () => {
    expect(nonNegativeInteger(-2, "診間數")).toBe("診間數不得小於 0。");
  });
  it("3. negative staff count is rejected", () => {
    expect(nonNegativeInteger(-3, "員工人數")).toBe("員工人數不得小於 0。");
  });
  it("4. non-integer exam rooms and staff count are rejected", () => {
    expect(nonNegativeInteger(2.5, "診間數")).toBe("診間數必須為整數。");
    expect(nonNegativeInteger(0.5, "員工人數")).toBe("員工人數必須為整數。");
  });
  it("5. blank or whitespace clinicName is rejected", () => {
    expect(requiredText("", "診所名稱")).not.toBeNull();
    expect(requiredText("   ", "診所名稱")).not.toBeNull();
    expect(validateProjectForm({ ...base, clinicName: "  " }).clinicName).toBeDefined();
  });
  it("6. blank or whitespace specialtyName is rejected", () => {
    expect(validateProjectForm({ ...base, specialtyName: "" }).specialtyName).toBeDefined();
    expect(validateProjectForm({ ...base, specialtyName: " \t " }).specialtyName).toBeDefined();
    expect(validateProjectForm(base)).toEqual({});
  });
  it("7. zero values are valid and are saved", () => {
    expect(nonNegative(0, "預計坪數")).toBeNull();
    expect(nonNegativeInteger(0, "診間數")).toBeNull();
    expect(nonNegativeInteger(null, "員工人數")).toBeNull();
    const repo = new LocalStorageProjectRepository(localStorage);
    const b = createProjectBundle(base);
    b.settings = { ...b.settings, spaceAreaPing: 0, examRoomsCount: 0, staffCount: 0 };
    repo.saveProject(b);
    const s = repo.getProject(b.project.id)?.settings;
    expect([s?.spaceAreaPing, s?.examRoomsCount, s?.staffCount]).toEqual([0, 0, 0]);
  });
});

describe("autosave across project switches", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  const seed = () => {
    const repo = getProjectRepository();
    const a = createProjectBundle({ ...base, projectName: "A" });
    const b = createProjectBundle({ ...base, projectName: "B" });
    repo.saveProject(a);
    repo.saveProject(b);
    return { repo, a: a.project.id, b: b.project.id };
  };
  const setPing = (ws: ReturnType<typeof useProjectWorkspaceState>["workspace"], v: number) =>
    ws!.update((x) => ({ ...x, settings: { ...x.settings, spaceAreaPing: v } }));

  it("8. fast A → B → A switching keeps each project's data in its own key", () => {
    const { repo, a, b } = seed();
    const { result, rerender } = renderHook(({ id }) => useProjectWorkspaceState(id), {
      initialProps: { id: a },
    });
    act(() => setPing(result.current.workspace, 11));
    rerender({ id: b }); // inside the 400ms window
    expect(result.current.workspace?.bundle.project.id).toBe(b);
    act(() => setPing(result.current.workspace, 22));
    rerender({ id: a });
    expect(result.current.workspace?.bundle.settings.spaceAreaPing).toBe(11);
    act(() => vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 3));
    expect(repo.getProject(a)?.settings.spaceAreaPing).toBe(11);
    expect(repo.getProject(b)?.settings.spaceAreaPing).toBe(22);
  });

  it("9. leaving a project inside the debounce window does not lose its pending edit", () => {
    const { repo, a, b } = seed();
    const { result, rerender, unmount } = renderHook(({ id }) => useProjectWorkspaceState(id), {
      initialProps: { id: a },
    });
    act(() => setPing(result.current.workspace, 33));
    expect(repo.getProject(a)?.settings.spaceAreaPing).toBeNull(); // not saved yet (debounced)
    rerender({ id: b });
    expect(repo.getProject(a)?.settings.spaceAreaPing).toBe(33);
    expect(repo.getProject(b)?.settings.spaceAreaPing).toBeNull();
    // Back to the list (unmount) also flushes.
    act(() => setPing(result.current.workspace, 44));
    unmount();
    expect(repo.getProject(b)?.settings.spaceAreaPing).toBe(44);
    expect(repo.getProject(a)?.settings.spaceAreaPing).toBe(33);
  });
});
