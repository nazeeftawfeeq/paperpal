import * as React from "react";
import { Dialog as SheetPrimitive } from "radix-ui";
import { XIcon } from "lucide-react";

import { cn } from "../../lib/utils";

function Sheet(props: React.ComponentProps<typeof SheetPrimitive.Root>) {
  return <SheetPrimitive.Root data-slot="sheet" {...props} />;
}

function SheetTrigger(props: React.ComponentProps<typeof SheetPrimitive.Trigger>) {
  return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />;
}

function SheetClose(props: React.ComponentProps<typeof SheetPrimitive.Close>) {
  return <SheetPrimitive.Close data-slot="sheet-close" {...props} />;
}

function SheetPortal(props: React.ComponentProps<typeof SheetPrimitive.Portal>) {
  return <SheetPrimitive.Portal data-slot="sheet-portal" {...props} />;
}

function SheetOverlay({ className, ...props }: React.ComponentProps<typeof SheetPrimitive.Overlay>) {
  return (
    <SheetPrimitive.Overlay
      data-slot="sheet-overlay"
      className={cn(
        "tw:fixed tw:inset-0 tw:z-[1100] tw:bg-black/50 tw:data-[state=open]:animate-in tw:data-[state=open]:fade-in-0 tw:data-[state=closed]:animate-out tw:data-[state=closed]:fade-out-0",
        className,
      )}
      {...props}
    />
  );
}

function SheetContent({
  className,
  children,
  side = "right",
  showCloseButton = true,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Content> & {
  side?: "top" | "right" | "bottom" | "left";
  showCloseButton?: boolean;
}) {
  return (
    <SheetPortal>
      <SheetOverlay />
      <SheetPrimitive.Content
        data-slot="sheet-content"
        className={cn(
          "pp-ui tw:fixed tw:z-[1100] tw:flex tw:flex-col tw:gap-4 tw:bg-background tw:text-foreground tw:shadow-xl tw:outline-none tw:transition tw:ease-in-out tw:data-[state=open]:animate-in tw:data-[state=closed]:animate-out tw:data-[state=closed]:duration-200 tw:data-[state=open]:duration-300",
          side === "right" &&
            "tw:inset-y-0 tw:right-0 tw:h-full tw:w-3/4 tw:border-l tw:border-border tw:sm:max-w-sm tw:data-[state=closed]:slide-out-to-right tw:data-[state=open]:slide-in-from-right",
          side === "left" &&
            "tw:inset-y-0 tw:left-0 tw:h-full tw:w-3/4 tw:border-r tw:border-border tw:sm:max-w-sm tw:data-[state=closed]:slide-out-to-left tw:data-[state=open]:slide-in-from-left",
          side === "top" &&
            "tw:inset-x-0 tw:top-0 tw:h-auto tw:border-b tw:border-border tw:data-[state=closed]:slide-out-to-top tw:data-[state=open]:slide-in-from-top",
          side === "bottom" &&
            "tw:inset-x-0 tw:bottom-0 tw:h-auto tw:rounded-t-2xl tw:border-t tw:border-border tw:pb-[env(safe-area-inset-bottom)] tw:data-[state=closed]:slide-out-to-bottom tw:data-[state=open]:slide-in-from-bottom",
          className,
        )}
        {...props}
      >
        {children}
        {showCloseButton && (
          <SheetPrimitive.Close
            data-slot="sheet-close"
            className="pp-compact-icon tw:absolute tw:top-3.5 tw:right-3.5 tw:inline-flex tw:size-7 tw:items-center tw:justify-center tw:rounded-md tw:text-muted-foreground tw:transition-colors tw:hover:bg-accent tw:hover:text-foreground"
          >
            <XIcon className="tw:size-4" />
            <span className="tw:sr-only">Close</span>
          </SheetPrimitive.Close>
        )}
      </SheetPrimitive.Content>
    </SheetPortal>
  );
}

function SheetHeader({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="sheet-header" className={cn("tw:flex tw:flex-col tw:gap-1.5 tw:p-4", className)} {...props} />;
}

function SheetFooter({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="sheet-footer" className={cn("tw:mt-auto tw:flex tw:flex-col tw:gap-2 tw:p-4", className)} {...props} />;
}

function SheetTitle({ className, ...props }: React.ComponentProps<typeof SheetPrimitive.Title>) {
  return (
    <SheetPrimitive.Title
      data-slot="sheet-title"
      className={cn("tw:text-base tw:font-semibold tw:text-foreground", className)}
      {...props}
    />
  );
}

function SheetDescription({ className, ...props }: React.ComponentProps<typeof SheetPrimitive.Description>) {
  return (
    <SheetPrimitive.Description
      data-slot="sheet-description"
      className={cn("tw:text-sm tw:text-muted-foreground", className)}
      {...props}
    />
  );
}

export {
  Sheet,
  SheetTrigger,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetFooter,
  SheetTitle,
  SheetDescription,
};
