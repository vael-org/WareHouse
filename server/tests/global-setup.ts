import "dotenv/config";
import { execSync } from "node:child_process";

/**
 * Applies migrations to the isolated test database (non-destructive
 * `migrate deploy`). Refuses to run against anything not named *_test so the
 * suite can never touch dev or production data.
 */
export default function setup() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL must be set to run tests");
  const dbName = new URL(url).pathname.slice(1);
  if (!dbName.endsWith("_test")) throw new Error(`Refusing to run tests against non-test database "${dbName}"`);
  execSync("npx prisma migrate deploy", { stdio: "inherit", env: { ...process.env, DATABASE_URL: url } });
}
