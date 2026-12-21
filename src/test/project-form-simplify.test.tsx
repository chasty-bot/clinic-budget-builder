/** PF01–PF07: V1.1 Phase 1 simplified project creation and legacy-safe editing. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ProjectFormDialog } from "@/components/projects/ProjectFormDialog";
import {
  applyProjectEdit,
  commitProject,
  createProjectBundle,
  getProjectRepository,
  persistedVersionOf,
} from "@/lib/projectStore";
import { validateProjectForm } from "@/lib/validation";

const noop = () => {};

beforeEach(() => {
  cleanup();
  localStorage.clear();
});

describe("V1.1 Phase 1 project form", () => {
  it("PF01 new form shows only clinic name and specialty", () => {
    render(<ProjectFormDialog open onOpenChange={noop} onSubmit={noop} />);
    expect(screen.getByLabelText("診所名稱 *")).toBeInTheDocument();
    expect(screen.getByLabelText("科別 *")).toHaveAttribute("role", "combobox");
    for (const hidden of ["案號", "專案名稱", "顧問", "縣市區域", "備註", "狀態"]) {
      expect(screen.queryByLabelText(hidden, { exact: false })).not.toBeInTheDocument();
      expect(screen.queryByText(hidden, { exact: false })).not.toBeInTheDocument();
    }
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
  });

  it("PF02 edit form keeps clinic, specialty, status, city and notes; hides legacy fields", () => {
    const legacy = createProjectBundle({
      projectName: "舊專案名稱",
      clinicName: "安心診所",
      specialtyName: "牙科",
      projectCode: "CB-001",
      consultantName: "王顧問",
      cityDistrict: "台北市大安區",
      notes: "舊備註",
    }).project;
    render(<ProjectFormDialog open onOpenChange={noop} onSubmit={noop} initial={legacy} />);
    expect(screen.getByLabelText("診所名稱 *")).toHaveValue("安心診所");
    expect(screen.getByLabelText("科別 *")).toHaveTextContent("牙科");
    expect(screen.getByLabelText("狀態")).toBeInTheDocument();
    expect(screen.getByLabelText("縣市區域")).toHaveValue("台北市大安區");
    expect(screen.getByLabelText("備註")).toHaveValue("舊備註");
    for (const hidden of ["案號", "專案名稱", "顧問"]) {
      expect(screen.queryByLabelText(hidden, { exact: false })).not.toBeInTheDocument();
    }
    for (const value of ["舊專案名稱", "CB-001", "王顧問"]) {
      expect(screen.queryByDisplayValue(value)).not.toBeInTheDocument();
    }
  });

  it("PF03 new form does not submit while clinic name and specialty are blank", () => {
    const onSubmit = vi.fn();
    render(<ProjectFormDialog open onOpenChange={noop} onSubmit={onSubmit} />);
    fireEvent.click(screen.getByRole("button", { name: "建立並進入" }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText("請填寫診所名稱與科別。")).toBeInTheDocument();
  });

  it("PF04 validateProjectForm requires clinicName and specialtyName but not projectName", () => {
    expect(validateProjectForm({ clinicName: "安心診所", specialtyName: "牙科" })).toEqual({});
    expect(validateProjectForm({ clinicName: "  ", specialtyName: "牙科" })).toEqual({
      clinicName: expect.any(String),
    });
    expect(validateProjectForm({ clinicName: "安心診所", specialtyName: "" })).toEqual({
      specialtyName: expect.any(String),
    });
  });

  it("PF05 createProjectBundle defaults projectName to clinicName and other fields to null", () => {
    const { project } = createProjectBundle({ clinicName: "安心診所", specialtyName: "牙科" });
    expect(project.projectName).toBe("安心診所");
    expect(project.projectCode).toBeNull();
    expect(project.consultantName).toBeNull();
    expect(project.cityDistrict).toBeNull();
    expect(project.notes).toBeNull();
    expect(
      createProjectBundle({ projectName: "P", clinicName: "C", specialtyName: "牙科" }).project
        .projectName,
    ).toBe("P");
  });

  it("PF06 two projects with the same clinic name coexist under different ids", async () => {
    const input = { clinicName: "安心診所", specialtyName: "牙科" };
    const a = createProjectBundle(input);
    const b = createProjectBundle({ ...input, specialtyName: "眼科" });
    expect(a.project.id).not.toBe(b.project.id);
    expect((await commitProject(a, 0)).status).toBe("success");
    expect((await commitProject(b, 0)).status).toBe("success");
    const repo = getProjectRepository();
    expect(repo.listProjects().filter((p) => p.clinicName === "安心診所")).toHaveLength(2);
    expect(repo.getProject(a.project.id)?.project.specialtyName).toBe("牙科");
    expect(repo.getProject(b.project.id)?.project.specialtyName).toBe("眼科");
  });

  it("PF07 editing a legacy project keeps projectName, projectCode and consultantName", async () => {
    const legacy = createProjectBundle({
      projectName: "舊專案名稱",
      clinicName: "安心診所",
      specialtyName: "牙科",
      projectCode: "CB-001",
      consultantName: "王顧問",
    });
    expect((await commitProject(legacy, 0)).status).toBe("success");
    const repo = getProjectRepository();
    const stored = repo.getProject(legacy.project.id)!;
    const edited = {
      ...stored,
      project: applyProjectEdit(stored.project, {
        clinicName: "新安心診所",
        specialtyName: "眼科",
        status: "in_progress",
        cityDistrict: "台中市西區",
        notes: "新備註",
      }),
    };
    expect((await commitProject(edited, persistedVersionOf(stored))).status).toBe("success");
    const after = repo.getProject(legacy.project.id)!.project;
    expect(after).toMatchObject({
      id: legacy.project.id,
      projectName: "舊專案名稱",
      projectCode: "CB-001",
      consultantName: "王顧問",
      clinicName: "新安心診所",
      specialtyName: "眼科",
      status: "in_progress",
      cityDistrict: "台中市西區",
      notes: "新備註",
    });
  });
});
