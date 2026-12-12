import { Prisma } from "../generated/prisma/client.js";

export const Decimal = Prisma.Decimal;
export type Decimal = Prisma.Decimal;

/** Decimal -> JS number rounded to cents, for JSON responses only. All arithmetic stays in Decimal. */
export const toMoney = (d: Prisma.Decimal | number | string | null | undefined): number =>
  d == null ? 0 : Number(new Prisma.Decimal(d).toDecimalPlaces(2));

/** Cost prices keep 4 decimal places (weighted averages of cheap items need sub-cent precision). */
export const toCost = (d: Prisma.Decimal | number | string | null | undefined): number =>
  d == null ? 0 : Number(new Prisma.Decimal(d).toDecimalPlaces(4));

export const round2 = (d: Prisma.Decimal) => d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
export const round4 = (d: Prisma.Decimal) => d.toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);
