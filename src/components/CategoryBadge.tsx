import { Coffee, Compass, Cpu, Heart, Landmark } from "lucide-react";
import type { PlaceCategory, TranslationKey } from "../facade/index.ts";

const CATEGORY_ICONS: Record<PlaceCategory, typeof Compass> = {
  travel: Compass,
  cafe: Coffee,
  tech_hub: Cpu,
  landmark: Landmark,
  personal: Heart,
};

export const CATEGORY_TRANSLATION_KEYS: Record<PlaceCategory, TranslationKey> = {
  travel: "category.travel",
  cafe: "category.cafe",
  tech_hub: "category.tech_hub",
  landmark: "category.landmark",
  personal: "category.personal",
};

interface CategoryBadgeProps {
  readonly category: PlaceCategory;
  readonly label: string;
}

export function CategoryBadge({ category, label }: CategoryBadgeProps) {
  const Icon = CATEGORY_ICONS[category];
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-slate-700/70 bg-slate-800/80 px-2 py-0.5 text-xs font-medium text-slate-300">
      <Icon className="h-3 w-3 text-slate-400" />
      {label}
    </span>
  );
}
