import "server-only";
import { allSources, sourceOptions } from "@/lib/lead-sources";
import { stageMap } from "@/lib/lead-stages";
import type { DropdownOption } from "@/components/Dropdown";

// Options for the webhook forms (sources, and each desk's open stages).

export async function webhookFormOptions(currentSource?: string | null) {
  const [sources, stages] = await Promise.all([allSources(), stageMap()]);
  const stageOptions: Record<string, DropdownOption[]> = {};
  for (const [desk, list] of Object.entries(stages)) {
    stageOptions[desk] = list.filter((s) => s.kind === "open").map((s) => ({ value: s.key, label: s.label }));
  }
  return { sources, sourceOptions: sourceOptions(sources, currentSource), stageOptions };
}
