import type * as React from "react";
import { Toaster as Sonner, type ToasterProps } from "sonner";

/** Toasts for the new UI. `theme` follows the viewer's light/dark setting. */
function Toaster(props: ToasterProps) {
  return (
    <Sonner
      className="pp-ui"
      position="bottom-right"
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
        } as React.CSSProperties
      }
      {...props}
    />
  );
}

export { Toaster };
