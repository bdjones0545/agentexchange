import type { SkillPass } from "./skillChecks.js";

export type ListingRecord = {
  listing_id: string;
  store_key: string;
  replyMinutes?: number;
  /** Current skill check passes (skill_check_results). */
  skillPasses?: SkillPass[];
  paid: number;
  repeat_buyers: number;
  dated: number;
  on_time: number;
  reviewed: number;
  stars: number | null;
  disputed: number;
  seller_usd_cents: number | null;
};
