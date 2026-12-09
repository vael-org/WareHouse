import "dotenv/config";

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required environment variable: ${name}`);
  return v;
}

export const config = {
  env: process.env.NODE_ENV ?? "development",
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: required("DATABASE_URL"),
  jwtSecret: required("JWT_SECRET"),
  jwtExpiresIn: (process.env.JWT_EXPIRES_IN ?? "12h") as `${number}h`,
  corsOrigin: (process.env.CORS_ORIGIN ?? "http://localhost:5173").split(","),
  taxRate: Number(process.env.TAX_RATE ?? 0),
  currency: process.env.CURRENCY ?? "USD",
};

if (config.env === "production" && config.jwtSecret.length < 32) {
  throw new Error("JWT_SECRET must be at least 32 characters in production");
}
