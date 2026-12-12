import { prisma } from "../lib/prisma.js";
import { Decimal, round2, toMoney } from "../lib/money.js";
import { notFound } from "../lib/errors.js";

/**
 * Cash-up figures for one shift (used live while open, and frozen on close).
 * Expected cash = opening float + cash takings of completed sales
 *                 - cash refunds paid out of this drawer.
 * Contains no cost or profit, so it is safe for shopkeepers.
 */
export async function shiftSummary(shiftId: number) {
  const shift = await prisma.shift.findUnique({ where: { id: shiftId }, include: { user: { select: { id: true, name: true } } } });
  if (!shift) throw notFound("Shift not found");

  const sales = await prisma.sale.findMany({
    where: { shiftId },
    select: { status: true, paymentMethod: true, subtotal: true, discountAmount: true, taxAmount: true, totalSellingAmount: true },
  });
  const refunds = await prisma.refund.findMany({ where: { shiftId }, select: { paymentMethod: true, totalAmount: true } });

  const zero = () => new Decimal(0);
  const byMethod: Record<"CASH" | "CARD" | "DIGITAL", { count: number; amount: Decimal }> = {
    CASH: { count: 0, amount: zero() },
    CARD: { count: 0, amount: zero() },
    DIGITAL: { count: 0, amount: zero() },
  };
  let gross = zero(), discounts = zero(), tax = zero(), voidedAmount = zero(), voidedCount = 0, completed = 0;
  for (const s of sales) {
    if (s.status === "VOIDED") {
      voidedCount++;
      voidedAmount = voidedAmount.add(s.totalSellingAmount);
      continue;
    }
    completed++;
    byMethod[s.paymentMethod].count++;
    byMethod[s.paymentMethod].amount = byMethod[s.paymentMethod].amount.add(s.totalSellingAmount);
    gross = gross.add(s.totalSellingAmount);
    discounts = discounts.add(s.discountAmount);
    tax = tax.add(s.taxAmount);
  }
  const cashRefunds = refunds.filter((r) => r.paymentMethod === "CASH").reduce((a, r) => a.add(r.totalAmount), zero());
  const expected = round2(shift.openingFloat.add(byMethod.CASH.amount).sub(cashRefunds));

  return {
    id: shift.id,
    user: shift.user,
    status: shift.status,
    openedAt: shift.openedAt,
    closedAt: shift.closedAt,
    openingFloat: toMoney(shift.openingFloat),
    salesCount: completed,
    grossTakings: toMoney(gross),
    discounts: toMoney(discounts),
    taxCollected: toMoney(tax),
    byPaymentMethod: Object.entries(byMethod).map(([method, v]) => ({ method, count: v.count, amount: toMoney(v.amount) })),
    voidedCount,
    voidedAmount: toMoney(voidedAmount),
    cashRefunds: toMoney(cashRefunds),
    refundsCount: refunds.length,
    expectedCash: shift.status === "CLOSED" && shift.expectedCash ? toMoney(shift.expectedCash) : toMoney(expected),
    countedCash: shift.countedCash == null ? null : toMoney(shift.countedCash),
    cashDifference: shift.cashDifference == null ? null : toMoney(shift.cashDifference),
    closingNote: shift.closingNote,
    _expected: expected,
  };
}
