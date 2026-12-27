import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from "react";

const DOCK_BTN_SIZE = 28;
const DOCK_BTN_INSET = 8;

/** Keep the previous object when nothing moved, so re-renders stay bounded. */
function sameStyle(
  a: CSSProperties | undefined,
  b: CSSProperties | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.top === b.top &&
    a.left === b.left &&
    a.right === b.right &&
    a.bottom === b.bottom
  );
}

function findToolUiCard(root: HTMLElement): HTMLElement | null {
  return (
    root.querySelector<HTMLElement>("[data-octop-plugin-ui]") ??
    root.querySelector<HTMLElement>(".octop-builtin-ui-fallback") ??
    null
  );
}

/**
 * Place the dock button at the top-right of the plugin card without changing
 * the card's layout width (avoid fit-content / inline-grid shrink-to-fit).
 */
export function useToolUiDockButtonStyle(
  enabled: boolean,
  deps: unknown[] = [],
): {
  wrapRef: RefObject<HTMLDivElement | null>;
  buttonStyle: CSSProperties | undefined;
} {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [buttonStyle, setButtonStyle] = useState<CSSProperties | undefined>();

  const update = useCallback(() => {
    const root = wrapRef.current;
    // ResizeObserver fires on every layout change; set a fresh object each time
    // and the resulting render re-triggers the observer → "Maximum update
    // depth exceeded". Bail out when the computed style is unchanged.
    const commit = (next: CSSProperties | undefined) =>
      setButtonStyle((prev) => (sameStyle(prev, next) ? prev : next));
    if (!root || !enabled) {
      commit(undefined);
      return;
    }
    const card = findToolUiCard(root);
    if (!card) {
      commit({ top: DOCK_BTN_INSET, right: DOCK_BTN_INSET });
      return;
    }
    const rootRect = root.getBoundingClientRect();
    const cardRect = card.getBoundingClientRect();
    commit({
      top: Math.max(0, cardRect.top - rootRect.top) + DOCK_BTN_INSET,
      left:
        Math.max(0, cardRect.right - rootRect.left) -
        DOCK_BTN_SIZE -
        DOCK_BTN_INSET,
    });
  }, [enabled]);

  useLayoutEffect(() => {
    update();
    if (!enabled) return;
    const root = wrapRef.current;
    if (!root) return;

    const ro = new ResizeObserver(() => update());
    ro.observe(root);
    const card = findToolUiCard(root);
    if (card) ro.observe(card);

    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- caller passes render-invalidating deps
  }, [enabled, update, ...deps]);

  return { wrapRef, buttonStyle };
}
