import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import Triage from "../../../src/ws/screens/Triage";

vi.mock("../../../src/content/workspace", () => ({
  workspace: {
    triage: [
      {
        slug: "unscored",
        title: "Unscored Idea",
        url: null,
        claim: "No score yet",
        assetClass: "equities",
        score: null,
        redFlags: [],
        missing: [],
        reason: "",
      },
      {
        slug: "scored-3",
        title: "Scored Three",
        url: null,
        claim: "Test claim",
        assetClass: "equities",
        score: 3,
        redFlags: [],
        missing: [],
        reason: "",
      },
    ],
  },
}));

describe("Triage screen", () => {
  it("shows score: null rows at MIN SCORE 0 with — and hides them above 0", () => {
    render(
      <MemoryRouter initialEntries={["/workspace/triage"]}>
        <Triage />
      </MemoryRouter>,
    );
    expect(screen.getByText("Unscored Idea")).toBeInTheDocument();
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.getByText("Scored Three")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Minimum triage score"), {
      target: { value: "1" },
    });
    expect(screen.queryByText("Unscored Idea")).not.toBeInTheDocument();
    expect(screen.getByText("Scored Three")).toBeInTheDocument();
  });
});
