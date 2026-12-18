import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { WorkingCapitalPanel } from "@/components/workspace/WorkingCapitalPanel";
import {
  useProjectWorkspaceState,
  WorkspaceContext,
  type Workspace,
} from "@/hooks/use-project-workspace";
import { putDraft, resetDraftDbForTests } from "@/lib/projectDraftStore";
import {
  commitProject,
  createProjectBundle,
  projectKey,
  type ProjectBundle,
} from "@/lib/projectStore";
import type { ClinicSettings, ContingencyType } from "@/types/budget";

const base = { projectName: "P", clinicName: "C", specialtyName: "牙科" };
let ws: Workspace | null = null;

function Harness({ id }: { id: string }) {
  const { workspace } = useProjectWorkspaceState(id);
  ws = workspace;
  if (!workspace) return null;
  return (
    <WorkspaceContext.Provider value={workspace}>
      <WorkingCapitalPanel />
    </WorkspaceContext.Provider>
  );
}

async function open() {
  const b = createProjectBundle(base);
  await commitProject(b, 0);
  const view = render(<Harness id={b.project.id} />);
  return { b, view };
}

const field = () => screen.getByLabelText(/^預備金/) as HTMLInputElement;
const settings = () => ws!.bundle.settings;
const mode = (name: "百分比" | "固定金額") => fireEvent.click(screen.getByRole("radio", { name }));
const change = (value: string) => fireEvent.change(field(), { target: { value } });

beforeEach(() => {
  cleanup();
  localStorage.clear();
  resetDraftDbForTests();
  ws = null;
});

describe("independent contingency inputs", () => {
  it("CT01 switching modes restores each value and editing one never changes the other", async () => {
    const { b, view } = await open();
    expect(field().value).toBe("10");

    mode("固定金額");
    expect(field().value).toBe("");
    expect(settings().contingencyPercentValue).toBe(10);
    expect(settings().contingencyFixedValue).toBeNull();

    change("300000");
    expect(field().value).toBe("300,000");
    expect(settings().contingencyFixedValue).toBe(300000);
    expect(settings().contingencyPercentValue).toBe(10);

    mode("百分比");
    expect(field().value).toBe("10");
    change("12.5");
    expect(settings().contingencyPercentValue).toBe(12.5);
    expect(settings().contingencyFixedValue).toBe(300000);

    mode("固定金額");
    expect(field().value).toBe("300,000");
    change("250000");
    expect(settings().contingencyFixedValue).toBe(250000);
    expect(settings().contingencyPercentValue).toBe(12.5);

    await act(async () => view.unmount());
    const saved = JSON.parse(localStorage.getItem(projectKey(b.project.id))!) as ProjectBundle;
    expect(saved.settings.contingencyPercentValue).toBe(12.5);
    expect(saved.settings.contingencyFixedValue).toBe(250000);

    render(<Harness id={b.project.id} />);
    expect(field().value).toBe("250,000");
    mode("百分比");
    expect(field().value).toBe("12.5");
  });

  it("CT02 blank stays null and explicit zero remains a valid independent value", async () => {
    await open();
    mode("固定金額");
    change("0");
    expect(settings().contingencyFixedValue).toBe(0);
    expect(settings().contingencyPercentValue).toBe(10);
    change("");
    expect(settings().contingencyFixedValue).toBeNull();
    mode("百分比");
    expect(field().value).toBe("10");
    change("0");
    expect(settings().contingencyPercentValue).toBe(0);
    expect(settings().contingencyFixedValue).toBeNull();
  });

  it.each(["percent", "fixed"] as ContingencyType[])(
    "CT03 a legacy %s IndexedDB draft is normalized on recovery without copying units",
    async (type) => {
      const b = createProjectBundle(base);
      await commitProject(b, 0);
      const legacyValue = type === "percent" ? 17 : 300000;
      const legacySettings: Partial<ClinicSettings> = {
        ...b.settings,
        contingencyType: type,
        contingencyValue: legacyValue,
      };
      delete legacySettings.contingencyPercentValue;
      delete legacySettings.contingencyFixedValue;
      await putDraft({
        projectId: b.project.id,
        baseVersion: 1,
        draftVersion: 2,
        revision: Date.now(),
        syncedToMain: false,
        bundle: { ...b, settings: legacySettings as ClinicSettings },
        savedAt: new Date().toISOString(),
      });

      render(<Harness id={b.project.id} />);
      await waitFor(() =>
        expect(
          type === "percent"
            ? ws?.bundle.settings.contingencyPercentValue
            : ws?.bundle.settings.contingencyFixedValue,
        ).toBe(legacyValue),
      );
      expect(ws?.bundle.settings.contingencyType).toBe(type);
      expect(ws?.bundle.settings.contingencyPercentValue).toBe(
        type === "percent" ? legacyValue : null,
      );
      expect(ws?.bundle.settings.contingencyFixedValue).toBe(type === "fixed" ? legacyValue : null);
      expect(ws?.budget.contingencyValue).toBe(legacyValue);
    },
  );
});
