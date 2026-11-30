import type { ElementType, HTMLAttributes, ReactNode } from "react";

import { cn } from "../../lib/utils";
import { DROP_TARGET_CLASS, useFolderDropTarget } from "./useLibraryDnd";

/** A simple element (breadcrumb segment, header) that is a drop target for folder `dest`. */
export function FolderDropZone({
  dest,
  as: Tag = "span",
  className,
  acceptFiles,
  onAutoExpand,
  children,
  ...rest
}: {
  dest: number | null | undefined;
  as?: ElementType;
  className?: string;
  acceptFiles?: boolean;
  onAutoExpand?: () => void;
  children: ReactNode;
} & Omit<HTMLAttributes<HTMLElement>, "className" | "children">) {
  const { dropMode, handlers } = useFolderDropTarget(dest, { acceptFiles, onAutoExpand });
  return (
    <Tag
      {...rest}
      {...(handlers ?? {})}
      data-drop-target={handlers ? (dropMode ?? "idle") : undefined}
      className={cn(className, dropMode && DROP_TARGET_CLASS)}
    >
      {children}
    </Tag>
  );
}
