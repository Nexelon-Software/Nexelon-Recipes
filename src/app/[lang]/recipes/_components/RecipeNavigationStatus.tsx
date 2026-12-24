"use client";

import { LoaderCircle } from "lucide-react";
import { useLinkStatus } from "next/link";

export function RecipeNavigationStatus({ label }: { label: string }) {
  const { pending } = useLinkStatus();
  if (!pending) return null;

  return (
    <span
      role="status"
      className="bg-background absolute inset-0 grid place-items-center rounded-md"
    >
      <LoaderCircle aria-hidden className="size-4 motion-safe:animate-spin" />
      <span className="sr-only">{label}</span>
    </span>
  );
}
