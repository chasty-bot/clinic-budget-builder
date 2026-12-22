import { QueryClient } from "@tanstack/react-query";
import { createRouter, rootRouteId } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";

import { routeTree } from "@/routeTree.gen";
import { TABS } from "@/routes/_authenticated/projects.$projectId";

// Match routes without running loaders or rendering: loaders may need a server or
// network the test run lacks, and jsdom never loads the stylesheets React waits on.
describe("App routing", () => {
  it("matches a page for / instead of falling back to not found", () => {
    const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });

    const matches = router.matchRoutes("/");

    expect(matches.at(-1)?.routeId).not.toBe(rootRouteId);
  });

  it("keeps overview first in the single tab array used by desktop and mobile navigation", () => {
    expect(TABS.map((tab) => tab.id)).toEqual([
      "overview",
      "basic",
      "M3_space",
      "M4_equipment",
      "M5_admin",
      "M6_pre_opening",
      "working_capital",
      "operating",
    ]);
  });
});
