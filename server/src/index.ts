import { createApp } from "./app.js";
import { config } from "./config.js";
import { prisma } from "./lib/prisma.js";
import { bootstrapAdmin } from "./bootstrap.js";

await bootstrapAdmin();

const server = createApp().listen(config.port, () => {
  console.log(`WMS API listening on http://localhost:${config.port}`);
});

const shutdown = async () => {
  server.close();
  await prisma.$disconnect();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
