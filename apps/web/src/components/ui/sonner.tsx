import type * as React from "react";
import { Toaster as Sonner, type ToasterProps } from "sonner";

/** Global toasts wired to ThemeProvider's light/dark theme. */
function Toaster(props: ToasterProps) {
  return (
    <Sonner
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
