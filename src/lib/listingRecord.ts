export type ListingRecord = {
  listing_id: string;
  store_key: string;
  replyMinutes?: number;
  paid: number;
  repeat_buyers: number;
  dated: number;
  on_time: number;
  reviewed: number;
  stars: number | null;
  disputed: number;
  seller_usd_cents: number | null;
};
