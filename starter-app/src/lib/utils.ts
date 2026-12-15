// Small helper functions used across the app.
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

// Joins class names and merges conflicting Tailwind classes.
// When two classes clash, the later one wins.
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
