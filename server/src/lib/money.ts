import { Prisma } from "../generated/prisma/client.js";

export const Decimal = Prisma.Decimal;
export type Decimal = Prisma.Decimal;

/** Decimal -> JS number rounded to cents, for JSON responses only. All arithmetic stays in Decimal. */
export const toMoney = (d: Prisma.Decimal | number | string | null | undefined): number =>
  d == null ? 0 : Number(new Prisma.Decimal(d).toDecimalPlaces(2));
