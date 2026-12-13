export const agencyPrices = { monthly: 4900, yearly: 49000 } as const;
export type Interval = keyof typeof agencyPrices;
export type AgencyStatus = {
  enabled: boolean;
  state: "standard" | "active" | "ending" | "failed" | "processing" | "review";
  cadence: Interval | null;
  paidUntil: string | null;
  pending: Interval | null;
  canManage: boolean;
};
