type Bounds = Pick<DOMRect, "left" | "right" | "top" | "bottom">;

const gap = 7;
const inset = 8;

export function messagePopoverBounds(timeline: Bounds, viewport: Bounds, headerBottom: number, minimumHeight: number) {
  const left = Math.max(timeline.left, viewport.left + inset);
  const right = Math.min(timeline.right, viewport.right - inset);
  const top = Math.max(timeline.top, headerBottom, viewport.top + inset);
  const viewportBottom = viewport.bottom - inset;
  const timelineBottom = Math.min(timeline.bottom, viewportBottom);
  // In a short window, borrow space from the composer before clipping the controls.
  const bottom = timelineBottom - top < minimumHeight ? viewportBottom : timelineBottom;
  return { left, right, top, bottom };
}

export function messagePopoverPlacement(anchor: Pick<Bounds, "right" | "top" | "bottom">, width: number, desiredHeight: number, bounds: Bounds, minimumHeight: number) {
  const left = Math.max(bounds.left, Math.min(anchor.right - width, bounds.right - width));
  const belowStart = Math.max(bounds.top, anchor.bottom + gap);
  const aboveEnd = Math.min(bounds.bottom, anchor.top - gap);
  const below = Math.max(0, bounds.bottom - belowStart);
  const above = Math.max(0, aboveEnd - bounds.top);
  const min = Math.min(minimumHeight, desiredHeight);

  if (Math.max(below, above) < min) {
    const maxHeight = Math.min(desiredHeight, Math.max(0, bounds.bottom - bounds.top));
    const centered = (anchor.top + anchor.bottom - maxHeight) / 2;
    const top = Math.max(bounds.top, Math.min(centered, bounds.bottom - maxHeight));
    return { left, top, maxHeight };
  }
  const opensBelow = below >= desiredHeight || (above < desiredHeight && below >= above);
  const maxHeight = Math.min(desiredHeight, opensBelow ? below : above);
  return { left, top: opensBelow ? belowStart : aboveEnd - maxHeight, maxHeight };
}
