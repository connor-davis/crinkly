import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export function Empty({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="empty"
      className={cn(
        "flex min-w-0 flex-col items-center justify-center gap-4 rounded-xl border border-dashed px-5 py-10 text-center",
        className,
      )}
      {...props}
    />
  );
}
export function EmptyHeader(props: ComponentProps<"div">) {
  return (
    <div
      data-slot="empty-header"
      className="flex max-w-sm flex-col items-center gap-2"
      {...props}
    />
  );
}
export function EmptyMedia(props: ComponentProps<"div">) {
  return (
    <div
      data-slot="empty-media"
      className="mb-2 flex shrink-0 justify-center"
      {...props}
    />
  );
}
export function EmptyTitle(props: ComponentProps<"h2">) {
  return (
    <h2
      data-slot="empty-title"
      className="text-xl font-semibold tracking-tight"
      {...props}
    />
  );
}
export function EmptyDescription(props: ComponentProps<"p">) {
  return (
    <p
      data-slot="empty-description"
      className="text-sm text-muted-foreground"
      {...props}
    />
  );
}
