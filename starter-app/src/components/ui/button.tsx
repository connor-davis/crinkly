// shadcn/ui button: the standard button used across the app.
import type { ComponentProps } from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 min-h-11 px-4 rounded-lg font-semibold text-sm transition-colors disabled:opacity-50 disabled:pointer-events-none cursor-pointer [&_svg]:size-4",
  {
    variants: {
      variant: {
        plain:
          "min-h-11 bg-transparent p-0 rounded-none text-inherit font-inherit",
        default: "bg-primary text-primary-foreground hover:bg-[#f3d377]",
        outline: "border border-border bg-secondary hover:bg-accent",
        ghost: "text-white/75 hover:bg-white/10 hover:text-white",
      },
    },
    defaultVariants: { variant: "default" },
  },
);
function Button({
  className,
  variant,
  asChild = false,
  ...props
}: ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : "button";
  return (
    <Comp
      data-slot="button"
      className={cn(buttonVariants({ variant }), className)}
      {...props}
    />
  );
}
export { Button, buttonVariants };
