import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import InMotion from "../../src/sections/InMotion";

it("renders an empty state for a chain without artifact stages", () => {
  render(<InMotion chain={{ slug: "empty", title: "Empty", stages: [] }} />);
  expect(screen.queryByRole("tab")).not.toBeInTheDocument();
  expect(screen.getByText(/No completed experiment chains yet/i)).toBeInTheDocument();
});

it("wires tabpanel ARIA attributes and supports arrow-key navigation", async () => {
  render(
    <InMotion
      chain={{
        slug: "c1",
        title: "Chain",
        stages: [
          { kind: "article", title: "a.md", body: "article body", repoPath: "a.md" },
          { kind: "spec", title: "s.yaml", body: "spec body", repoPath: "s.yaml" },
        ],
      }}
    />,
  );
  const articleTab = screen.getByRole("tab", { name: /SOURCE ARTICLE/i });
  const specTab = screen.getByRole("tab", { name: /STRATEGY SPEC/i });
  const panel = screen.getByRole("tabpanel");
  expect(articleTab).toHaveAttribute("aria-controls", panel.id);
  expect(panel).toHaveAttribute("aria-labelledby", articleTab.id);

  articleTab.focus();
  await userEvent.keyboard("{ArrowRight}");
  expect(specTab).toHaveAttribute("aria-selected", "true");
  expect(screen.getByText("spec body")).toBeInTheDocument();

  await userEvent.keyboard("{ArrowLeft}");
  expect(articleTab).toHaveAttribute("aria-selected", "true");
  expect(screen.getByText("article body")).toBeInTheDocument();
});
