import { prisma } from "./prisma.js";

/** The single app_settings row (created by migration; upserted defensively). */
export async function getSettings() {
  return prisma.appSettings.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} });
}
