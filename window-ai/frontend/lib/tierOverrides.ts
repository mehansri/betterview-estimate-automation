import type { EstimateTier, TierOverrides } from "@/lib/api";

/** Window line id -> the changes of the group an option picked it into (services/customer_estimates.py tier_line_overrides). */
export function tierLineOverrides(tier: Pick<EstimateTier, "line_groups">): Map<string, TierOverrides> {
  const picked = new Map<string, TierOverrides>();
  for (const group of tier.line_groups || []) for (const id of group.line_ids) if (!picked.has(id)) picked.set(id, group.overrides);
  return picked;
}
