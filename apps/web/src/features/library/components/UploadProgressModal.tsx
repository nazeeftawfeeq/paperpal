import type { ReactNode } from "react";

import { Popover, PopoverContent, PopoverTrigger } from "../../../components/ui/popover";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "../../../components/ui/sheet";
import { useViewport } from "../../../hooks/useViewport";
import type { UploadItem } from "../types/upload";
import { UploadProgressItem } from "./UploadProgressItem";

export type { UploadItem };

export interface UploadProgressModalProps {
  uploads: UploadItem[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The Uploads pill/button that anchors the Popover on desktop and opens the Sheet on mobile. */
  trigger: ReactNode;
  onRemove: (id: number) => void;
  onRetry: (id: number) => void;
  onCancel: (id: number) => void;
}

function summarize(uploads: UploadItem[]) {
  const active = uploads.filter((u) => u.status !== "completed" && u.status !== "failed").length;
  const completed = uploads.filter((u) => u.status === "completed").length;
  const failed = uploads.filter((u) => u.status === "failed").length;
  const parts = [`${active} active`, `${completed} ready`];
  if (failed > 0) parts.push(`${failed} failed`);
  return parts.join(" · ");
}

export function UploadProgressModal({
  uploads,
  open,
  onOpenChange,
  trigger,
  onRemove,
  onRetry,
  onCancel,
}: UploadProgressModalProps) {
  const { isPhone } = useViewport();
  const summary = summarize(uploads);

  const list = (
    <div className="tw:max-h-[60dvh] tw:overflow-y-auto tw:sm:max-h-96">
      {uploads.map((upload) => (
        <UploadProgressItem
          key={upload.id}
          upload={upload}
          onRemove={onRemove}
          onRetry={onRetry}
          onCancel={onCancel}
        />
      ))}
    </div>
  );

  if (isPhone) {
    return (
      <Sheet open={open && uploads.length > 0} onOpenChange={onOpenChange}>
        <SheetTrigger asChild>{trigger}</SheetTrigger>
        <SheetContent side="bottom" className="tw:gap-0 tw:overflow-hidden tw:p-0">
          <SheetHeader className="tw:border-b tw:border-border tw:px-4 tw:py-3">
            <SheetTitle className="tw:text-sm">Uploads</SheetTitle>
            <SheetDescription className="tw:text-xs tw:tabular-nums">{summary}</SheetDescription>
          </SheetHeader>
          {list}
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <Popover open={open && uploads.length > 0} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} className="tw:w-96 tw:overflow-hidden tw:p-0">
        <div className="tw:flex tw:items-baseline tw:justify-between tw:gap-2 tw:border-b tw:border-border tw:bg-muted/40 tw:px-3.5 tw:py-2.5">
          <span className="tw:text-sm tw:font-semibold tw:text-foreground">Uploads</span>
          <span className="tw:text-xs tw:tabular-nums tw:text-muted-foreground">{summary}</span>
        </div>
        {list}
      </PopoverContent>
    </Popover>
  );
}
