import { describe, expect, it } from "vitest";
import { agencyPrices, applyAction, changePlan, effectivePlan, hasAgency, planKey, readPlan, renewalDay, standard } from "../src/lib/agency";
import { pageMetadata } from "../src/content/metadata";

const today = "2026-12-13";
const active = applyAction(standard(), "monthly", today);

describe("Agency billing simulation", () => {
  it("starts on Standard and keeps plan information out of search", () => {
    expect(hasAgency(standard())).toBe(false);
    expect(pageMetadata("/contracts/agency")).toMatchObject({ noindex: true });
    expect(agencyPrices.yearly).toBeLessThan(12 * agencyPrices.monthly);
  });
  it("prices yearly and monthly plans separately", () => {
    const year = applyAction(standard(), "yearly", today);
    expect(year.due).toBe("2027-12-13");
    expect(year.history[0].cents).toBe(agencyPrices.yearly);
    expect(active.history[0].cents).toBe(agencyPrices.monthly);
    expect(active.due).toBe("2027-01-13");
    expect(hasAgency(active)).toBe(true);
  });
  it("handles short months without drifting and restores leap day", () => {
    const jan = applyAction(standard(), "monthly", "2028-01-31");
    expect(jan.due).toBe("2028-02-29");
    expect(effectivePlan(jan, jan.due).due).toBe("2028-03-31");
    expect(renewalDay("2028-02-29", "yearly")).toBe("2029-02-28");
    expect(renewalDay("2031-02-28", "yearly", 29)).toBe("2032-02-29");
  });
  it("switches interval only on renewal and never bills a period twice", () => {
    const switchPlan = applyAction(active, "yearly", today);
    expect(switchPlan.interval).toBe("monthly");
    expect(switchPlan.history[0].cents).toBeUndefined();
    const renewed = effectivePlan(switchPlan, switchPlan.due);
    expect(renewed).toMatchObject({ interval: "yearly", due: "2028-01-13" });
    expect(renewed.history[0].cents).toBe(agencyPrices.yearly);
    expect(effectivePlan(renewed, switchPlan.due)).toBe(renewed);
    expect(applyAction(switchPlan, "monthly", today).nextInterval).toBe("monthly");
  });
  it("retains access until the exact end of the paid period and supports resuming", () => {
    const ending = applyAction(active, "cancel", today);
    expect(hasAgency(effectivePlan(ending, "2027-01-12"))).toBe(true);
    expect(hasAgency(effectivePlan(ending, "2027-01-13"))).toBe(false);
    const resumed = applyAction(ending, "resume", "2027-01-12");
    expect(effectivePlan(resumed, ending.due).due).toBe("2027-02-13");
    expect(() => applyAction(ending, "resume", ending.due)).toThrow();
  });
  it("pauses Agency on a failed renewal and permits retry or exit", () => {
    const failed = applyAction(active, "fail", today);
    expect(hasAgency(failed)).toBe(false);
    expect(failed.history[0].cents).toBeUndefined();
    expect(applyAction(failed, "retry", today)).toMatchObject({ status:"active", due:"2027-02-13" });
    expect(applyAction(failed, "end", today).status).toBe("standard");
    expect(() => applyAction(failed, "advance", today)).toThrow();
  });
  it("moves the simulation without changing work order dates and can reset", () => {
    const next = applyAction(active, "advance", today);
    expect(next.clock).toBe("2027-01-13");
    expect(next.due).toBe("2027-02-13");
    expect(applyAction(next, "reset", today)).toEqual(standard());
  });
  it("rejects stale confirmations and corrupt data without changing other profile records", () => {
    const data = new Map<string, string>();
    const store = {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
    } as Storage;
    changePlan(store, "buyer", standard(), "monthly", today);
    expect(readPlan(store, "other", today)).toEqual(standard());
    expect(() => changePlan(store, "buyer", standard(), "monthly", today)).toThrow();
    expect(readPlan(store, "buyer", today).history).toHaveLength(1);
    store.setItem(planKey("buyer"), JSON.stringify({ ...active, due: "bad-date" }));
    expect(() => readPlan(store, "buyer", today)).toThrow();
    expect(data.size).toBe(1);
  });
});
