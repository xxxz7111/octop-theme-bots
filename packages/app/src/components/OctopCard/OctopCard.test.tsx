import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { OctopCard, OctopCardState } from "./OctopCard";

describe("OctopCard", () => {
  it("marks clickable cards and lets nested buttons stop propagation", () => {
    const onClick = vi.fn();
    const onInnerClick = vi.fn();
    render(
      <OctopCard clickable onClick={onClick}>
        <span>Card body</span>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onInnerClick();
          }}
        >
          Inner
        </button>
      </OctopCard>,
    );

    const card = screen.getByText("Card body").closest('[data-slot="octop-card"]');
    expect(card).toHaveClass("cursor-pointer");

    fireEvent.click(card as HTMLElement);
    expect(onClick).toHaveBeenCalledTimes(1);

    // Clicking an inner button that stops propagation must not trigger the card.
    const inner = screen.getByRole("button", { name: "Inner" });
    fireEvent.click(inner);
    expect(onInnerClick).toHaveBeenCalledTimes(1);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("applies semantic tone classes on OctopCardState", () => {
    const { rerender } = render(
      <OctopCardState tone="success">Connected</OctopCardState>,
    );
    expect(screen.getByText("Connected").className).toMatch(/bg-success\/15/);

    rerender(<OctopCardState tone="danger">Disconnected</OctopCardState>);
    expect(screen.getByText("Disconnected").className).toMatch(
      /bg-destructive\/15/,
    );

    rerender(<OctopCardState tone="info">Configured</OctopCardState>);
    expect(screen.getByText("Configured").className).toMatch(/bg-info\/15/);
  });
});
