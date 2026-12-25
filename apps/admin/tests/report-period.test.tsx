import assert from "node:assert/strict";
import { test } from "node:test";
import { cnyToVnd, decimalText, formatCny, parseCny, parseHundredths, parseRate, rateWarning } from "../src/lib/cny";
import { xlsxFileName } from "../src/lib/download";
import { buildCreateReceiptPayload, buildEditReceiptPayload, inventoryPermissions, type ReceiptFormDraft } from "../src/lib/inventory-forms";
import { readListAddress, stockReportAddress, writeListAddress } from "../src/lib/list-address";
import { currentSelection, periodQuery, resolvePeriod, shiftSelection, type ReportKind } from "../src/lib/report-period";
import { changeText, reportFilters, reportSelection, stepNames } from "../src/lib/stock-report";
import { niceCeiling } from "../src/components/reports/step-chart";

const variant = "00000000-0000-7000-8000-000000000101";
const other = "00000000-0000-7000-8000-000000000102";

function bounds(kind: ReportKind, date: string) {
  const result = resolvePeriod({ kind, date, start: "", end: "" });
  assert.ok("period" in result);
  return [result.period.from, result.period.to, result.period.label];
}

test("BR-INV-16 periods follow the Vietnam calendar across weeks, quarters, years and leap days", () => {
  assert.deepEqual(bounds("day", "2028-02-29"), ["2028-02-29", "2028-03-01", "Ngày 29/02/2028"]);
  assert.deepEqual(bounds("week", "2027-01-01"), ["2026-12-28", "2027-01-04", "Tuần 28/12/2026 – 03/01/2027"]);
  assert.deepEqual(bounds("week", "2026-12-27").slice(0, 2), ["2026-12-21", "2026-12-28"]);
  assert.deepEqual(bounds("week", "2026-12-28").slice(0, 2), ["2026-12-28", "2027-01-04"]);
  assert.deepEqual(bounds("month", "2028-02-10").slice(0, 2), ["2028-02-01", "2028-03-01"]);
  assert.deepEqual(bounds("quarter", "2026-12-31"), ["2026-10-01", "2027-01-01", "Quý 4/2026"]);
  assert.deepEqual(bounds("quarter", "2027-01-01").slice(0, 2), ["2027-01-01", "2027-04-01"]);
  assert.deepEqual(bounds("year", "2028-06-01"), ["2028-01-01", "2029-01-01", "Năm 2028"]);
  assert.ok("error" in resolvePeriod({ kind: "day", date: "2027-02-29", start: "", end: "" }));
});

test("previous and next period meet without a gap, and a custom one moves by its own length", () => {
  for (const kind of ["day", "week", "month", "quarter", "year"] as const) {
    const now = { kind, date: "2027-01-01", start: "", end: "" };
    const before = bounds(kind, shiftSelection(now, -1).date);
    const after = bounds(kind, shiftSelection(now, 1).date);
    const current = bounds(kind, now.date);
    assert.equal(before[1], current[0], kind);
    assert.equal(after[0], current[1], kind);
  }
  const custom = { kind: "custom" as const, date: "2026-12-25", start: "2028-02-27", end: "2028-03-01" };
  const { start, end } = shiftSelection(custom, -1);
  assert.deepEqual([start, end], ["2028-02-23", "2028-02-26"]);
  assert.deepEqual(periodQuery(custom), { period: "custom", from: "2028-02-27", to: "2028-03-01" });
  assert.deepEqual(periodQuery(currentSelection("week", "2026-12-25")), { period: "week", date: "2026-12-25" });
});

test("BR-INV-15 yuan input is read the Vietnamese way and shown at the server's rounding", () => {
  assert.equal(parseHundredths("3650,5"), 365050);
  assert.equal(parseHundredths("3.650,5"), 365050);
  assert.equal(parseHundredths("3650.5"), 365050);
  assert.equal(parseHundredths("3.650"), 365000);
  assert.equal(parseHundredths("128.55"), 12855);
  for (const bad of ["", "abc", "-1", "1,234", "1.23.4", "1e3", "3,650.5"]) assert.equal(parseHundredths(bad), null, bad);
  assert.equal(cnyToVnd("128,55", "3650,5"), 469_272);
  assert.equal(cnyToVnd("1,15", "3650"), 4_198);
  assert.equal(cnyToVnd("0,01", "1050"), 11);
  assert.equal(cnyToVnd("0,01", "1049"), 10);
  assert.equal(cnyToVnd("9999999,99", "10000"), 99_999_999_900);
  assert.equal(cnyToVnd("", "3650"), null);
  assert.equal(parseCny("128,5"), 128.5);
  assert.throws(() => parseCny("-1"));
  assert.equal(parseRate("3.650,55"), 3650.55);
  for (const bad of ["0", "365", "36500", "3650,555"]) assert.throws(() => parseRate(bad), /./, bad);
  assert.equal(decimalText(3650.5), "3650,5");
  assert.equal(formatCny(1234.5), "1.234,5 tệ");
  assert.equal(rateWarning("3700", 3650), null);
  assert.match(rateWarning("4650", 3650)!, /Cao hơn lần trước 27,4%/);
  assert.match(rateWarning("3065", 3650)!, /Thấp hơn/);
  assert.equal(rateWarning("4650", null), null);
});

const yuanDraft: ReceiptFormDraft = {
  supplierName: "", receivedAt: "", note: "", currency: "CNY", exchangeRate: "3650,5",
  lines: [{ variantId: variant, quantity: "2", unitCostVnd: "999", unitCostCny: "128,55", isExisting: true }]
};

test("a yuan receipt sends yuan prices and one rate, never a đồng figure of its own", () => {
  assert.deepEqual(buildCreateReceiptPayload(yuanDraft).payload, {
    supplierName: null, note: null, receivedAt: null, currency: "CNY", exchangeRate: 3650.5,
    lines: [{ variantId: variant, quantity: 2, unitCostCny: 128.55 }]
  });
  const wrong = buildCreateReceiptPayload({ ...yuanDraft, exchangeRate: "365", lines: [{ ...yuanDraft.lines[0], unitCostCny: "" }] });
  assert.match(wrong.errors!.exchangeRate!, /1\.000 đến 10\.000/);
  assert.ok(wrong.errors!.lineFields[variant].unitCostCny);
});

test("editing keeps what a person without costs cannot see, and names the currency only when it changes", () => {
  const blind = { ...yuanDraft, exchangeRate: "", lines: [{ ...yuanDraft.lines[0], unitCostCny: "" }] };
  assert.deepEqual(buildEditReceiptPayload("v1", blind, false, "CNY").payload, {
    rowVersion: "v1", supplierName: null, note: null, receivedAt: null, lines: [{ variantId: variant, quantity: 2 }]
  });
  assert.ok(buildEditReceiptPayload("v1", blind, true, "CNY").errors);
  assert.ok(buildEditReceiptPayload("v1", blind, false, "VND").errors);
  const added = { ...blind, lines: [...blind.lines, { variantId: other, quantity: "1", unitCostVnd: "", unitCostCny: "", isExisting: false }] };
  assert.ok(buildEditReceiptPayload("v1", added, false, "CNY").errors!.lineFields[other].unitCostCny);
  assert.equal(buildEditReceiptPayload("v1", yuanDraft, true, "VND").payload!.currency, "CNY");
  const back = buildEditReceiptPayload("v1", { ...yuanDraft, currency: "VND" }, true, "CNY").payload!;
  assert.deepEqual([back.currency, back.exchangeRate, back.lines], ["VND", undefined, [{ variantId: variant, quantity: 2, unitCostVnd: 999 }]]);
});

test("the stock report opens only with both rights", () => {
  assert.equal(inventoryPermissions(["inventory.read", "costs.read"]).canViewReport, true);
  assert.equal(inventoryPermissions(["inventory.read", "inventory.write"]).canViewReport, false);
  assert.equal(inventoryPermissions(["costs.read"]).canViewReport, false);
});

test("report address, filters and words", () => {
  const address = readListAddress("?period=week&date=2026-12-25&category=none&show=missing_cost&tab=nope&page=2", stockReportAddress);
  assert.deepEqual(address, { period: "week", date: "2026-12-25", category: "none", show: "missing_cost", page: "2" });
  assert.equal(writeListAddress(address, stockReportAddress), "period=week&date=2026-12-25&category=none&show=missing_cost&page=2");
  assert.deepEqual(reportFilters(address), { q: undefined, typeId: undefined, categoryId: undefined, uncategorized: true, show: "missing_cost" });
  assert.equal(reportSelection({}, "2026-12-25").kind, "month");
  assert.equal(changeText(125, 100), "So kỳ trước: tăng 25%");
  assert.equal(changeText(0, 100), "So kỳ trước: giảm 100%");
  assert.equal(changeText(5, 0), "Kỳ trước: 0");
  assert.equal(changeText(5, 5), "Bằng kỳ trước");
  const step = (from: string, to: string) => ({ from, to, receivedQuantity: 0, soldQuantity: 0, closingQuantity: null, closingValueVnd: null });
  assert.deepEqual(stepNames([step("2026-12-05", "2026-12-06"), step("2026-12-01", "2027-01-01"), step("2026-10-01", "2026-10-05")]).map(x => x.short), ["05/12", "T12", "01/10"]);
  for (const [value, top] of [[0, 1], [1, 2], [7, 8], [11, 20], [101, 200], [230_000_000, 300_000_000], [350_000_000, 400_000_000]]) assert.equal(niceCeiling(value), top);
  assert.equal(xlsxFileName('attachment; filename="bao-cao-kho_2026-12-01_2026-12-31.xlsx"', "x.xlsx"), "bao-cao-kho_2026-12-01_2026-12-31.xlsx");
  for (const bad of [null, 'attachment; filename="../a.xlsx"', 'attachment; filename="a.exe"']) assert.equal(xlsxFileName(bad, "x.xlsx"), "x.xlsx");
});
