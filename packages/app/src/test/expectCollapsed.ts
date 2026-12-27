import "@testing-library/jest-dom/vitest";
import { expect } from "vitest";

/**
 * Assert that a panel that was opened at least once is now hidden.
 *
 * `AssistantProcessSummary` passes `keepMounted={hasOpened}` to
 * `ReasoningContent` (upstream v0.1.3) so the expanded reasoning body is not
 * torn down and re-created on every collapse — an expensive remount. The
 * consequence is that the panel stays in the DOM after it closes, but Base
 * UI's `Collapsible.Panel` marks it `hidden`, so a stale
 * `not.toBeInTheDocument()` assertion no longer holds.
 *
 * This helper accepts both shapes: the element may be absent (before the panel
 * has ever been opened) or present but not visible (after it has been opened
 * and collapsed). It never silently passes on an actually-visible element.
 */
export function expectCollapsed(el: HTMLElement | null): void {
  if (el === null) return;
  expect(el).not.toBeVisible();
}
