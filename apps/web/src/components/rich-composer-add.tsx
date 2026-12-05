import { useEffect, useId, useRef, useState } from "react";
import { autoUpdate, computePosition, flip, offset, shift } from "@floating-ui/dom";
import { Braces, FileUp, Plus, Workflow, PanelsTopLeft } from "lucide-react";
import type { Tool } from "./rich-composer-tools";

export function AddMenu({ open, busy }: { open: (tool: Tool) => void; busy: boolean }) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const button = trigger.current;
    const popup = menu.current;
    if (!visible || !popup || !button) return;
    let active = true;
    const cleanup = autoUpdate(button, popup, () => {
      void computePosition(button, popup, { strategy: "fixed", placement: "top-start", middleware: [offset(7), flip(), shift({ padding: 8 })] })
        .then(({ x, y }) => {
          if (active) { popup.style.left = x + "px"; popup.style.top = y + "px"; }
        });
    });
    popup.querySelector("button")?.focus();
    return () => { active = false; cleanup(); };
  }, [visible]);
  const items = [
    ["canvas", "File, canvas, or list", PanelsTopLeft], ["snippet", "Text snippet", Braces],
    ["workflow", "Workflow", Workflow], ["files", "Upload from your computer", FileUp],
  ] as const;
  return <>
    <button type="button" ref={trigger} title="Add to message" aria-label="Add to message" popoverTarget={id}
      disabled={busy} aria-expanded={visible}><Plus size={18} aria-hidden /></button>
    <div id={id} ref={menu} popover="auto" className="rich-add-menu" role="region" aria-label="Add to message"
      onToggle={event => setVisible(event.currentTarget.matches(":popover-open"))}
      onKeyDown={event => {
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
        const index = buttons.findIndex(button => button === document.activeElement);
        buttons[event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
          : (index + (event.key === "ArrowDown" ? 1 : buttons.length - 1)) % buttons.length]?.focus();
      }}>
      {items.map(([value, label, Icon]) => <button key={value} type="button" onClick={() => { menu.current?.hidePopover(); open(value); }}>
        <Icon size={17} aria-hidden />{label}</button>)}
    </div>
  </>;
}
