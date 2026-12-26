import type { Condition } from "./types";

/** Parses the `data-filter` attribute JSON into valid conditions. */
export function parseLoopFilter(raw: string | null): Condition[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((entry): Condition[] => {
      if (!entry || typeof entry !== "object") return [];
      const item = entry as Record<string, unknown>;
      const field = typeof item.field === "string" ? item.field : "";
      const operator = typeof item.operator === "string" ? item.operator : "";
      if (!field || !operator) return [];
      return [
        {
          field,
          operator: operator as Condition["operator"],
          value: typeof item.value === "string" ? item.value : "",
        },
      ];
    });
  } catch {
    return [];
  }
}
