"use client";

import { Dialog } from "@base-ui/react/dialog";
import type { ReactNode } from "react";

function fitVisibleViewport(element: HTMLDivElement | null) {
  const viewport = window.visualViewport;
  if (!element || !viewport) return;

  const update = () => {
    // The visual viewport can shrink or pan independently when a keyboard opens.
    const { offsetLeft, offsetTop, width, height } = viewport;
    Object.assign(element.style, {
      left: `${offsetLeft}px`,
      top: `${offsetTop}px`,
      width: `${width}px`,
      height: `${height}px`,
    });
  };

  update();
  viewport.addEventListener("resize", update);
  viewport.addEventListener("scroll", update);
  return () => {
    viewport.removeEventListener("resize", update);
    viewport.removeEventListener("scroll", update);
  };
}

export function DialogContent({
  title,
  finalFocus,
  children,
}: {
  title: string;
  finalFocus: Dialog.Popup.Props["finalFocus"];
  children: ReactNode;
}) {
  return (
    <Dialog.Portal>
      <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/50" />
      <Dialog.Viewport
        ref={fitVisibleViewport}
        className="fixed inset-0 z-50 flex overflow-y-auto overscroll-contain p-4"
      >
        {/* Auto margins center the popup when it fits and leave its top reachable when it overflows. */}
        <Dialog.Popup
          finalFocus={finalFocus}
          className="bg-popover text-popover-foreground m-auto w-full max-w-sm shrink-0 rounded-lg border p-4 shadow-lg"
        >
          <Dialog.Title className="mb-3 text-lg font-semibold">
            {title}
          </Dialog.Title>
          {children}
        </Dialog.Popup>
      </Dialog.Viewport>
    </Dialog.Portal>
  );
}
