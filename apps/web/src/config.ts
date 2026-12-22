import { z } from "zod";

export interface AppConfig {
  readonly appUrl: string;
  readonly port: number;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

const appUrlSchema = z.string().superRefine((value, ctx) => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    ctx.addIssue({
      code: "custom",
      message: "must be an absolute http(s) URL",
    });
    return;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    ctx.addIssue({
      code: "custom",
      message: "must be an absolute http(s) URL",
    });
  }
});

const portSchema = z
  .string()
  .regex(/^[1-9]\d{0,4}$/, "must be an integer between 1 and 65535")
  .transform((value) => Number(value))
  .refine((value) => value >= 1 && value <= 65535, {
    message: "must be an integer between 1 and 65535",
  });

export function loadConfig(env: Record<string, string | undefined>): AppConfig {
  const issues: string[] = [];

  if (env.APP_URL === undefined || env.APP_URL.length === 0) {
    issues.push("APP_URL is required.");
  } else {
    const result = appUrlSchema.safeParse(env.APP_URL);
    if (!result.success) {
      issues.push(`APP_URL ${result.error.issues[0]?.message ?? "is invalid"}.`);
    }
  }

  let port = 3000;
  if (env.PORT !== undefined) {
    const result = portSchema.safeParse(env.PORT);
    if (!result.success) {
      issues.push(`PORT ${result.error.issues[0]?.message ?? "is invalid"}.`);
    } else {
      port = result.data;
    }
  }

  if (issues.length > 0) {
    throw new ConfigError(issues.join(" "));
  }

  return {
    appUrl: env.APP_URL ?? "",
    port,
  };
}
