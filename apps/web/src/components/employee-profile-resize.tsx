import { useLayoutEffect, useRef, useState } from "react";
import { clampProfileWidth, defaultProfileWidth, profileWidthBounds, profileWidthKey, readProfileWidth } from "@/lib/workspace/profile-width";

export function EmployeeProfileResize({ panelId }: { panelId: string }) {
  const handle = useRef<HTMLDivElement>(null);
  const layout = useRef<HTMLElement | null>(null);
  const preferred = useRef(defaultProfileWidth);
  const drag = useRef<{ id: number; x: number; width: number } | undefined>(undefined);
  const [size, setSize] = useState({ width: defaultProfileWidth, min: 320, max: 700 });

  function apply(requested: number) {
    const container = layout.current;
    if (!container || !container.clientWidth) return;
    const available = container.clientWidth;
    const width = clampProfileWidth(requested, available);
    container.style.setProperty("--employee-profile-width", width + "px");
    setSize({ width, ...profileWidthBounds(available) });
    return width;
  }

  useLayoutEffect(() => {
    const container = handle.current?.closest<HTMLElement>(".employee-profile-layout");
    if (!container) return;
    layout.current = container;
    try { preferred.current = readProfileWidth(localStorage.getItem(profileWidthKey)); }
    catch { /* Storage can be unavailable. */ }
    const observe = () => {
      if (drag.current && !handle.current?.getClientRects().length) {
        drag.current = undefined;
        container.removeAttribute("data-profile-resizing");
      }
      if (!drag.current) apply(preferred.current);
    };
    const observer = new ResizeObserver(observe);
    observer.observe(container);
    observe();
    return () => {
      observer.disconnect();
      container.removeAttribute("data-profile-resizing");
      container.style.removeProperty("--employee-profile-width");
      layout.current = null;
      drag.current = undefined;
    };
  }, []);

  function persist(requested: number, reset = false) {
    const width = apply(requested);
    if (width === undefined || width < 320) return;
    preferred.current = reset ? defaultProfileWidth : width;
    try { localStorage.setItem(profileWidthKey, String(preferred.current)); }
    catch { /* Resizing still works in the current panel. */ }
  }

  function finish(pointerId: number, requested?: number) {
    if (drag.current?.id !== pointerId) return;
    drag.current = undefined;
    layout.current?.removeAttribute("data-profile-resizing");
    if (requested === undefined) apply(preferred.current);
    else persist(requested);
  }

  return <div className="employee-profile-resize" ref={handle} role="separator" tabIndex={0}
    aria-label="Resize employee profile" aria-controls={panelId} aria-orientation="vertical"
    aria-valuemin={size.min} aria-valuemax={size.max} aria-valuenow={size.width} aria-valuetext={size.width + " pixels"}
    onPointerDown={event => {
      if (event.button !== 0 || !event.isPrimary || !layout.current) return;
      const panel = event.currentTarget.parentElement;
      if (!panel) return;
      event.preventDefault();
      event.currentTarget.focus({ preventScroll: true });
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { id: event.pointerId, x: event.clientX, width: panel.getBoundingClientRect().width };
      layout.current.setAttribute("data-profile-resizing", "");
    }}
    onPointerMove={event => {
      const current = drag.current;
      if (current?.id === event.pointerId) apply(current.width + current.x - event.clientX);
    }}
    onPointerUp={event => {
      const current = drag.current;
      if (current?.id === event.pointerId) finish(event.pointerId, current.width + current.x - event.clientX);
    }}
    onPointerCancel={event => finish(event.pointerId)}
    onLostPointerCapture={event => finish(event.pointerId)}
    onDoubleClick={() => persist(defaultProfileWidth, true)}
    onKeyDown={event => {
      const increments = { ArrowLeft: 16, ArrowRight: -16, Home: size.min - size.width, End: size.max - size.width };
      if (!(event.key in increments)) return;
      event.preventDefault();
      persist(size.width + increments[event.key as keyof typeof increments]);
    }} />;
}
