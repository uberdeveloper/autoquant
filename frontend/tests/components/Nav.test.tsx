import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import Nav from "../../src/components/Nav";

describe("Nav", () => {
  beforeEach(() => {
    document.documentElement.dataset.theme = "dark";
  });

  it("shows the next theme within the active mode in the skin tooltip", () => {
    render(
      <MemoryRouter>
        <Nav />
      </MemoryRouter>,
    );
    const btn = screen.getAllByRole("button", { name: /Cycle skin \(current: dark\)/i })[0];
    // in dark mode, the next skin after dark is terminal (not light)
    expect(btn).toHaveAttribute("title", "skin: dark → next: terminal");
  });

  it("toggles aria-expanded on the mobile menu button and closes on Escape", async () => {
    render(
      <MemoryRouter>
        <Nav />
      </MemoryRouter>,
    );
    const menuBtn = screen.getByRole("button", { name: "Menu" });
    expect(menuBtn).toHaveAttribute("aria-expanded", "false");

    await userEvent.click(menuBtn);
    expect(menuBtn).toHaveAttribute("aria-expanded", "true");

    await userEvent.keyboard("{Escape}");
    expect(menuBtn).toHaveAttribute("aria-expanded", "false");
  });
});
