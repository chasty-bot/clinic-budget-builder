import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/")({
  beforeLoad: () => {
    throw redirect({ to: "/projects" });
  },
  head: () => ({
    meta: [
      { title: "Clinic Builder｜診所開辦成本估算器" },
      { name: "description", content: "診所開辦專案管理與預算編列工具。" },
      { property: "og:title", content: "Clinic Builder｜診所開辦成本估算器" },
      { property: "og:description", content: "診所開辦專案管理與預算編列工具。" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
});
