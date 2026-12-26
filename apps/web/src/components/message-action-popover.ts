import { autoUpdate } from "@floating-ui/dom";
import { useLayoutEffect, type RefObject } from "react";
import { messagePopoverBounds, messagePopoverPlacement } from "@/lib/workspace/message-popover";

export function useMessagePopoverPlacement(open: boolean, popupRef: RefObject<HTMLDivElement | null>, anchorRef: RefObject<HTMLButtonElement | null>, picker = false) {
  useLayoutEffect(() => {
    const popup = popupRef.current;
    const anchor = anchorRef.current;
    const timeline = anchor?.closest(".timeline");
    if (!open || !popup || !anchor || !timeline) return;
    const chatHeader = timeline.closest(".chat")?.querySelector(".chat-header");
    const topbar = timeline.closest(".workspace")?.querySelector(".topbar");
    const visual = window.visualViewport;
    const minimumHeight = picker ? 220 : 44;
    let frame = 0;
    let searchFocused = false;

    function position() {
      if (!popup?.matches(":popover-open") || !anchor || !timeline) return;
      const viewport = {
        left: visual?.offsetLeft ?? 0,
        top: visual?.offsetTop ?? 0,
        width: visual?.width ?? document.documentElement.clientWidth,
        height: visual?.height ?? document.documentElement.clientHeight,
      };
      const edges = { ...viewport, right: viewport.left + viewport.width, bottom: viewport.top + viewport.height };
      const history = timeline.getBoundingClientRect();
      const trigger = anchor.getBoundingClientRect();
      const headerBottom = Math.max(chatHeader?.getBoundingClientRect().bottom ?? 0, topbar?.getBoundingClientRect().bottom ?? 0);
      const visibleTop = Math.max(history.top, headerBottom, viewport.top);
      const visibleBottom = Math.min(history.bottom, edges.bottom);
      const typingInPicker = picker && popup.contains(document.activeElement);
      const outsideHistory = trigger.bottom <= Math.max(history.top, headerBottom) || trigger.top >= history.bottom;
      const outsideViewport = trigger.bottom <= visibleTop || trigger.top >= visibleBottom;
      const bounds = messagePopoverBounds(history, edges, headerBottom, minimumHeight);
      if (!anchor.getClientRects().length || outsideHistory || (outsideViewport && !typingInPicker)
        || bounds.right <= bounds.left || bounds.bottom <= bounds.top) {
        popup.hidePopover();
        return;
      }

      popup.style.maxInlineSize = (bounds.right - bounds.left) + "px";
      const styles = getComputedStyle(popup);
      const chrome = [styles.paddingTop, styles.paddingBottom, styles.borderTopWidth, styles.borderBottomWidth]
        .reduce((total, value) => total + (parseFloat(value) || 0), 0);
      const height = picker ? 410 : chrome + Array.from(popup.children)
        .reduce((total, group) => total + group.getBoundingClientRect().height, 0);
      const { left, top, maxHeight } = messagePopoverPlacement(trigger, popup.getBoundingClientRect().width, height, bounds, minimumHeight);
      popup.style.left = left + "px";
      popup.style.top = top + "px";
      popup.style.setProperty("--message-popup-height", maxHeight + "px");
      popup.dataset.positioned = "true";

      if (picker && !searchFocused) {
        const input = popup.querySelector<HTMLInputElement>("input");
        if (input && getComputedStyle(input).visibility === "visible") {
          input.focus({ preventScroll: true });
          searchFocused = document.activeElement === input;
        }
        // The lazy picker can mount its input before its styles become visible.
        if (input && !searchFocused && !input.disabled) schedule();
      }
    }

    function schedule() {
      if (frame) return;
      frame = requestAnimationFrame(() => { frame = 0; position(); });
    }

    // A rapid close and reopen can coalesce into one native toggle event.
    // Reset focus for each opening even when React keeps the picker mounted.
    function resetPickerFocus() {
      searchFocused = false;
      schedule();
    }
    if (picker) popup.addEventListener("beforetoggle", resetPickerFocus);
    const sizes = new ResizeObserver(schedule);
    for (const element of [timeline, chatHeader, topbar]) {
      if (element) sizes.observe(element);
    }
    function observeGroups() {
      if (!picker && popup) {
        for (const group of popup.children) sizes.observe(group);
      }
    }
    observeGroups();
    const contents = new MutationObserver(() => {
      observeGroups();
      schedule();
    });
    contents.observe(popup, { childList: true, subtree: true, characterData: true });
    position();
    const stopTracking = autoUpdate(anchor, popup, schedule, { animationFrame: true });
    return () => {
      if (picker) popup.removeEventListener("beforetoggle", resetPickerFocus);
      stopTracking();
      contents.disconnect();
      sizes.disconnect();
      cancelAnimationFrame(frame);
      delete popup.dataset.positioned;
    };
  }, [anchorRef, open, picker, popupRef]);
}
