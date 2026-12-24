import { render, screen } from "@testing-library/react";
import Pipeline from "../../src/sections/Pipeline";
import type { Stage } from "../../src/content/snapshot";

const STAGES: Stage[] = [
  {
    index: "01",
    name: "Safe Stage",
    description: "Valid external link",
    artifact: "a.json",
    doc: "https://example.com/docs/01",
  },
  {
    index: "02",
    name: "JS Stage",
    description: "Unsafe javascript link",
    artifact: "b.json",
    doc: "javascript:alert(1)",
  },
  {
    index: "03",
    name: "Data Stage",
    description: "Unsafe data link",
    artifact: "c.json",
    doc: "data:text/html,<script>alert(1)</script>",
  },
];

describe("Pipeline", () => {
  it("links only http(s) doc URLs and renders unsafe schemes as plain text", () => {
    render(<Pipeline stages={STAGES} />);
    const safeLink = screen.getByRole("link", { name: /Safe Stage/i });
    expect(safeLink).toHaveAttribute("href", "https://example.com/docs/01");
    expect(safeLink).toHaveAttribute("rel", "noopener noreferrer");

    expect(screen.queryByRole("link", { name: /JS Stage/i })).not.toBeInTheDocument();
    expect(screen.getByText("JS Stage")).toBeInTheDocument();

    expect(screen.queryByRole("link", { name: /Data Stage/i })).not.toBeInTheDocument();
    expect(screen.getByText("Data Stage")).toBeInTheDocument();
  });

  it("renders direct <li> children inside <ol>", () => {
    const { container } = render(<Pipeline stages={STAGES} />);
    const ol = container.querySelector("ol");
    expect(ol).not.toBeNull();
    const children = [...ol!.children];
    expect(children.length).toBe(3);
    expect(children.every((el) => el.tagName === "LI")).toBe(true);
  });
});
