import assert from "node:assert/strict";
import { test } from "node:test";
import { nextSaleChange, SALE_SCHEDULE, scheduledSale } from "./saleSchedule";

const [yearEnd, newYear] = SALE_SCHEDULE;

test("year end becomes new year at midnight in Brasília and stops after the 3rd", () => {
  assert.equal(new Date(yearEnd.endsAt).toISOString(), "2027-01-01T03:00:00.000Z");
  assert.equal(new Date(newYear.endsAt).toISOString(), "2027-01-04T03:00:00.000Z");
  assert.equal(scheduledSale(yearEnd.startsAt - 1), null);
  assert.equal(scheduledSale(yearEnd.endsAt - 1)?.id, "fimdeano2026");
  assert.equal(scheduledSale(yearEnd.endsAt)?.id, "anonovo2027");
  assert.equal(scheduledSale(newYear.endsAt - 1)?.id, "anonovo2027");
  assert.equal(scheduledSale(newYear.endsAt), null);
});

test("the next change is the nearest edge, and none is left once it is all over", () => {
  assert.equal(nextSaleChange(yearEnd.startsAt), yearEnd.endsAt);
  assert.equal(nextSaleChange(yearEnd.endsAt), newYear.endsAt);
  assert.equal(nextSaleChange(newYear.endsAt), null);
});
