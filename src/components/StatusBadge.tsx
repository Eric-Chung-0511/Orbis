import type { PlaceStatus } from "../facade/index.ts";

interface StatusBadgeProps {
  readonly status: PlaceStatus;
  readonly label: string;
}

export function StatusBadge({ status, label }: StatusBadgeProps) {
  const isVisited = status === "visited";
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium tracking-wide ${
        isVisited
          ? "border border-emerald-500/30 bg-emerald-500/15 text-emerald-300"
          : "border border-amber-500/30 bg-amber-500/15 text-amber-300"
      }`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${
          isVisited ? "bg-emerald-400" : "bg-amber-400"
        }`}
      />
      {label}
    </span>
  );
}
