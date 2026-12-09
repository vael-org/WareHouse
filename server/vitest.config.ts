import "dotenv/config";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globalSetup: "./tests/global-setup.ts",
    env: {
      NODE_ENV: "test",
      DATABASE_URL: process.env.TEST_DATABASE_URL!,
      TAX_RATE: "0.07",
    },
    fileParallelism: false,
    testTimeout: 30_000,
  },
});
