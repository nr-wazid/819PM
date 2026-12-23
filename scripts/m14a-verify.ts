#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  catalogCategoryListResponseSchema,
  catalogCategoryResponseSchema,
  catalogExtraResponseSchema,
  catalogOfferingHistoryResponseSchema,
  catalogOfferingSnapshotResponseSchema,
  catalogOfferingUpsertResponseSchema,
  catalogPackageLineResponseSchema,
  catalogPublicResponseSchema,
  catalogServiceDetailResponseSchema,
  catalogServiceListResponseSchema,
  catalogServiceResponseSchema,
  claimOwnerResponseSchema,
  locationResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const WORKER_ENTRY = fileURLToPath(new URL("../apps/worker/src/cli.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M14A_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function pass(label: string): void {
  process.stdout.write(`PASS ${label}\n`);
}
interface Inspector {
  query<T>(sql: string, params?: unknown[]): Promise<T[]>;
  close(): Promise<void>;
}
function sqliteInspector(path: string): Inspector {
  const db = new Database(path, { readonly: true });
  return {
    async query<T>(s: string, p: unknown[] = []) {
      return db.query(s).all(...p) as T[];
    },
    async close() {
      db.close();
    },
  };
}
function pgInspector(url: string): Inspector {
  const pool = new Pool({ connectionString: url, max: 2 });
  return {
    async query<T>(s: string, p: unknown[] = []) {
      let index = 0;
      const converted = s.replaceAll("?", () => `$${++index}`);
      return (await pool.query(converted, p)).rows as T[];
    },
    async close() {
      await pool.end();
    },
  };
}
function cookieHeader(response: Response): string {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  const values =
    typeof headers.getSetCookie === "function"
      ? headers.getSetCookie()
      : [response.headers.get("set-cookie") ?? ""];
  return values
    .map((value) => value.split(";")[0] ?? "")
    .filter((value) => value.length > 0)
    .join("; ");
}
function parseJson(value: unknown): unknown {
  if (
    typeof value === "string" &&
    (value.startsWith("{") || value.startsWith("[") || value.startsWith('"'))
  ) {
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }
  return value;
}
async function freePort(): Promise<number> {
  const { createServer } = await import("node:net");
  const listener = createServer();
  await new Promise<void>((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", () => resolve());
  });
  const address = listener.address();
  const port = typeof address === "object" && address ? address.port : 0;
  await new Promise<void>((resolve) => listener.close(() => resolve()));
  return port;
}
interface Server {
  baseUrl: string;
  stop(): Promise<void>;
}
async function startServer(env: Record<string, string>, port: number): Promise<Server> {
  const child = spawn(process.execPath, [SERVER_ENTRY], {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    env: {
      PATH: process.env.PATH ?? "",
      HOME: process.env.HOME ?? "",
      TMPDIR: process.env.TMPDIR ?? "/tmp",
      NODE_ENV: "production",
      APP_URL: `http://127.0.0.1:${port}`,
      PORT: String(port),
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr?.on("data", (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  const baseUrl = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 30_000;
  let live = false;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`server exited: ${stderr.slice(0, 500)}`);
    try {
      if ((await fetch(`${baseUrl}/live`, { signal: AbortSignal.timeout(500) })).status === 200) {
        live = true;
        break;
      }
    } catch {
      // starting
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  check(live, `server not live: ${stderr.slice(0, 500)}`);
  return {
    baseUrl,
    async stop() {
      if (child.exitCode !== null) return;
      child.kill("SIGTERM");
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          if (child.exitCode === null) child.kill("SIGKILL");
          resolve();
        }, 4000);
        child.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    },
  };
}
async function _runWorker(env: Record<string, string>): Promise<void> {
  const args = [WORKER_ENTRY, "--once", `--worker-id=verify-worker-${process.pid}`];
  if (env.DB_DIALECT === "postgres") {
    args.push("--dialect=postgres", `--database-url=${env.DATABASE_URL ?? ""}`);
  } else {
    args.push("--dialect=sqlite", `--path=${env.SQLITE_PATH ?? ""}`);
  }
  const child = spawn(process.execPath, args, {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    env: {
      PATH: process.env.PATH ?? "",
      HOME: process.env.HOME ?? "",
      TMPDIR: process.env.TMPDIR ?? "/tmp",
      NODE_ENV: "production",
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout?.on("data", (chunk: Buffer) => {
    stdout += chunk.toString();
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  const exitCode = await new Promise<number>((resolve) => {
    child.once("exit", (code) => resolve(code ?? 1));
  });
  check(
    exitCode === 0,
    `worker failed (${exitCode}): ${stderr.slice(0, 500)} ${stdout.slice(-400)}`,
  );
}
async function req(
  baseUrl: string,
  path: string,
  options: {
    method?: string;
    body?: unknown;
    cookie?: string;
    headers?: Record<string, string>;
  } = {},
) {
  const headers: Record<string, string> = { origin: baseUrl, ...(options.headers ?? {}) };
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (options.cookie) headers.cookie = options.cookie;
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    redirect: "manual",
  });
  const text = await response.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: response.status, json, response, text };
}
function expectError(
  result: { status: number; json: unknown; text: string },
  status: number,
  code: string,
): void {
  check(
    result.status === status,
    `expected ${status} ${code}, got ${result.status} ${result.text}`,
  );
  const parsed = apiErrorResponseSchema.safeParse(result.json);
  check(parsed.success && parsed.data.code === code, `expected error ${code}, got ${result.text}`);
}
function _pageTree(title: string) {
  return {
    schemaVersion: 1,
    root: {
      id: "root",
      type: "page",
      props: { title },
      children: [
        {
          id: "sec-1",
          type: "section",
          props: { title: "Section" },
          children: [{ id: "card-1", type: "card", props: { title }, children: [] }],
        },
      ],
    },
  };
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m14a-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  if (dialect === "sqlite") {
    const path = join(workDir, "m14a.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m14a_${process.pid}`;
    await adminPool.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await adminPool.query(`CREATE DATABASE "${name}"`);
    createdDatabases.push(name);
    const url = new URL(PG_ADMIN_URL);
    url.pathname = `/${name}`;
    const target = url.toString();
    const setup = openPostgresDatabase(target);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "postgres", DATABASE_URL: target };
    inspector = pgInspector(target);
  }
  const port = await freePort();
  const claimToken = `m14a-claim-token-${dialect}-${process.pid}`;
  const serverEnv = {
    ...env,
    BETTER_AUTH_SECRET: `m14a-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: claimToken,
  };
  let server = await startServer(serverEnv, port);
  let base = server.baseUrl;
  try {
    const adminPage = await req(base, "/admin/catalog");
    check(
      adminPage.status === 200 &&
        adminPage.text.includes("Service catalog") &&
        adminPage.text.includes("Sortable menu") &&
        adminPage.text.includes("branch overrides") &&
        adminPage.text.includes("Visitor preview"),
      "catalog admin page missing",
    );
    const publicPage = await req(base, "/catalog");
    check(
      publicPage.status === 200 &&
        publicPage.text.includes("Catalog") &&
        publicPage.text.includes("appointment controls are not rendered"),
      "public catalog page missing",
    );
    const homePage = await req(base, "/");
    check(
      homePage.status === 200 &&
        homePage.text.includes("/admin/catalog") &&
        homePage.text.includes("/catalog"),
      "home catalog links missing",
    );
    const ownerEmail = `owner-m14a-${dialect}@example.test`;
    const claim = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: { email: ownerEmail, credential: PASSWORD, claimProof: claimToken },
    });
    check(claim.status === 201, `claim failed: ${claim.text}`);
    claimOwnerResponseSchema.parse(claim.json);
    const ownerSignIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    check(ownerSignIn.status === 200, "owner sign-in failed");
    const ownerCookie = cookieHeader(ownerSignIn.response);
    const staffSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: `staff-m14a-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, "staff sign-up failed");
    const staffCookie = cookieHeader(staffSignUp.response);

    expectError(await req(base, "/api/v1/catalog/categories"), 401, "UNAUTHENTICATED");
    expectError(
      await req(base, "/api/v1/catalog/categories", { cookie: staffCookie }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/catalog/services", {
        method: "POST",
        cookie: staffCookie,
        body: {
          categoryId: "x",
          title: "Nope",
          kind: "menu_item",
          pricing: "fixed",
          bookable: false,
        },
      }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/public/catalog?location=missing&locale=en"),
      404,
      "LOCATION_NOT_FOUND",
    );

    const businessSave = await req(base, "/api/v1/business", {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        name: `Cafe M14 ${dialect}`,
        locale: "en",
        currency: "USD",
        contact: { phone: "+15550200" },
      },
    });
    check(businessSave.status === 200, `business save failed: ${businessSave.text}`);
    const branchA = locationResponseSchema.parse(
      (
        await req(base, "/api/v1/locations", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            name: "Cafe Downtown",
            zone: "America/Chicago",
            address: { line1: "1 Main St", city: "Metro" },
          },
        })
      ).json,
    ).location;
    const branchB = locationResponseSchema.parse(
      (
        await req(base, "/api/v1/locations", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            name: "Cafe Uptown",
            zone: "America/Chicago",
            address: { line1: "9 Oak Ave", city: "Metro" },
          },
        })
      ).json,
    ).location;

    // Categories sortable by position.
    const drinks = catalogCategoryResponseSchema.parse(
      (
        await req(base, "/api/v1/catalog/categories", {
          method: "POST",
          cookie: ownerCookie,
          body: { name: "Drinks", position: 2 },
        })
      ).json,
    ).category;
    const food = catalogCategoryResponseSchema.parse(
      (
        await req(base, "/api/v1/catalog/categories", {
          method: "POST",
          cookie: ownerCookie,
          body: { name: "Food", position: 1 },
        })
      ).json,
    ).category;
    const packages = catalogCategoryResponseSchema.parse(
      (
        await req(base, "/api/v1/catalog/categories", {
          method: "POST",
          cookie: ownerCookie,
          body: { name: "Packages", position: 3 },
        })
      ).json,
    ).category;
    const categoriesBefore = catalogCategoryListResponseSchema.parse(
      (await req(base, "/api/v1/catalog/categories", { cookie: ownerCookie })).json,
    ).categories;
    check(
      categoriesBefore.map((entry) => entry.name).join(",") === "Food,Drinks,Packages",
      "category initial sort mismatch",
    );
    const reordered = catalogCategoryResponseSchema.parse(
      (
        await req(base, `/api/v1/catalog/categories/${drinks.id}`, {
          method: "PUT",
          cookie: ownerCookie,
          body: { position: 0 },
        })
      ).json,
    ).category;
    check(reordered.position === 0, "category reorder failed");
    const categoriesAfter = catalogCategoryListResponseSchema.parse(
      (await req(base, "/api/v1/catalog/categories", { cookie: ownerCookie })).json,
    ).categories;
    check(
      categoriesAfter.map((entry) => entry.name).join(",") === "Drinks,Food,Packages",
      "category sorted order mismatch",
    );

    // Services with pricing modes and validation rules.
    async function createService(body: Record<string, unknown>) {
      return req(base, "/api/v1/catalog/services", {
        method: "POST",
        cookie: ownerCookie,
        body,
      });
    }
    const espresso = catalogServiceResponseSchema.parse(
      (
        await createService({
          categoryId: drinks.id,
          title: "Espresso",
          kind: "menu_item",
          pricing: "fixed",
          bookable: false,
        })
      ).json,
    ).service;
    const flatWhite = catalogServiceResponseSchema.parse(
      (
        await createService({
          categoryId: drinks.id,
          title: "Flat White",
          kind: "menu_item",
          pricing: "starting",
          bookable: false,
        })
      ).json,
    ).service;
    const tasting = catalogServiceResponseSchema.parse(
      (
        await createService({
          categoryId: food.id,
          title: "Tasting Menu",
          kind: "menu_item",
          pricing: "quote",
          bookable: false,
        })
      ).json,
    ).service;
    const water = catalogServiceResponseSchema.parse(
      (
        await createService({
          categoryId: drinks.id,
          title: "Still Water",
          kind: "menu_item",
          pricing: "free",
          bookable: false,
        })
      ).json,
    ).service;
    const consultation = catalogServiceResponseSchema.parse(
      (
        await createService({
          categoryId: food.id,
          title: "Consultation",
          kind: "service",
          pricing: "fixed",
          durationMin: 30,
          bookable: true,
        })
      ).json,
    ).service;
    expectError(
      await createService({
        categoryId: food.id,
        title: "Invalid Bookable",
        kind: "service",
        pricing: "fixed",
        bookable: true,
      }),
      400,
      "INVALID_REQUEST",
    );
    const brunch = catalogServiceResponseSchema.parse(
      (
        await createService({
          categoryId: packages.id,
          title: "Brunch",
          kind: "package",
          pricing: "fixed",
          bookable: false,
        })
      ).json,
    ).service;
    const deluxe = catalogServiceResponseSchema.parse(
      (
        await createService({
          categoryId: packages.id,
          title: "Deluxe",
          kind: "package",
          pricing: "fixed",
          bookable: false,
        })
      ).json,
    ).service;

    async function putOffering(
      serviceId: string,
      locationId: string,
      body: Record<string, unknown>,
      headers?: Record<string, string>,
    ) {
      return req(base, `/api/v1/catalog/services/${serviceId}/offerings/${locationId}`, {
        method: "PUT",
        cookie: ownerCookie,
        body,
        ...(headers ? { headers } : {}),
      });
    }
    expectError(
      await putOffering(tasting.id, branchA.id, { amount: 1200, currency: "USD", visible: true }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await putOffering(espresso.id, branchA.id, { currency: "USD", visible: true }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await putOffering(water.id, branchA.id, { amount: null, currency: "USD", visible: true }),
      400,
      "INVALID_REQUEST",
    );
    const rowAfterInvalid = await inspector.query<{
      offerings: number | string;
      events: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM catalog_offering) AS offerings, (SELECT COUNT(*) FROM outbox WHERE event_type = 'offering.changed') AS events",
    );
    check(
      Number(rowAfterInvalid[0]?.offerings) === 0 && Number(rowAfterInvalid[0]?.events) === 0,
      "invalid offering pricing created rows or events",
    );

    const offerA = catalogOfferingUpsertResponseSchema.parse(
      (await putOffering(espresso.id, branchA.id, { amount: 350, currency: "USD", visible: true }))
        .json,
    );
    const offerB = catalogOfferingUpsertResponseSchema.parse(
      (await putOffering(espresso.id, branchB.id, { amount: 425, currency: "USD", visible: true }))
        .json,
    );
    check(
      offerA.version === 1 && offerB.version === 1,
      "initial espresso offering versions mismatch",
    );
    await putOffering(flatWhite.id, branchA.id, { amount: 450, currency: "USD", visible: true });
    await putOffering(flatWhite.id, branchB.id, { amount: 500, currency: "USD", visible: true });
    await putOffering(tasting.id, branchA.id, { currency: "USD", visible: true });
    await putOffering(water.id, branchA.id, { amount: 0, currency: "USD", visible: true });
    await putOffering(consultation.id, branchA.id, {
      amount: 2000,
      currency: "USD",
      visible: true,
    });

    // M14-1: branch prices, pricing modes, no appointment controls, missing assignment warning.
    const publicA = catalogPublicResponseSchema.parse(
      (await req(base, `/api/v1/public/catalog?location=${branchA.id}&locale=en`)).json,
    );
    const publicB = catalogPublicResponseSchema.parse(
      (await req(base, `/api/v1/public/catalog?location=${branchB.id}&locale=en`)).json,
    );
    const allItemsA = publicA.categories.flatMap((category) => category.items);
    const allItemsB = publicB.categories.flatMap((category) => category.items);
    const itemA = (id: string) => allItemsA.find((item) => item.serviceId === id);
    const itemB = (id: string) => allItemsB.find((item) => item.serviceId === id);
    check(
      publicA.categories.map((category) => category.name).join(",") === "Drinks,Food,Packages" &&
        itemA(espresso.id)?.price.amount === 350 &&
        itemA(espresso.id)?.price.display === "USD 3.50" &&
        itemA(flatWhite.id)?.price.display === "From USD 4.50" &&
        itemA(tasting.id)?.price.amount === null &&
        itemA(tasting.id)?.price.display === "Quote" &&
        itemA(water.id)?.price.amount === 0 &&
        itemA(water.id)?.price.display === "Free" &&
        itemA(consultation.id)?.bookable === true &&
        itemA(consultation.id)?.durationMin === 30 &&
        itemA(consultation.id)?.bookingAction === null &&
        itemB(espresso.id)?.price.amount === 425 &&
        itemB(espresso.id)?.price.display === "USD 4.25" &&
        itemB(flatWhite.id)?.price.display === "From USD 5.00" &&
        itemB(tasting.id) === undefined &&
        itemB(water.id) === undefined &&
        itemB(consultation.id) === undefined &&
        publicB.missingLocations.includes(consultation.id) &&
        publicA.missingLocations.length === 0 &&
        [...allItemsA, ...allItemsB].every((item) => item.bookingAction === null),
      `public branch catalog mismatch: A=${JSON.stringify(publicA)} B=${JSON.stringify(publicB)}`,
    );
    const adminServices = catalogServiceListResponseSchema.parse(
      (await req(base, "/api/v1/catalog/services", { cookie: ownerCookie })).json,
    ).services;
    const consultationRow = adminServices.find((row) => row.service.id === consultation.id);
    check(
      consultationRow?.missingLocations.join(",") === branchB.id,
      `admin missing assignment mismatch: ${JSON.stringify(consultationRow?.missingLocations)}`,
    );

    // M14-3: price edit refreshes public listing and preserves prior snapshot.
    const historyBefore = catalogOfferingHistoryResponseSchema.parse(
      (
        await req(base, `/api/v1/catalog/services/${espresso.id}/offerings/${branchA.id}/history`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    const snapshotV1Before = catalogOfferingSnapshotResponseSchema.parse(
      (
        await req(
          base,
          `/api/v1/catalog/services/${espresso.id}/offerings/${branchA.id}/versions/1`,
          { cookie: ownerCookie },
        )
      ).json,
    ).snapshot;
    check(
      historyBefore.entries.length === 1 &&
        historyBefore.entries[0]?.amount === 350 &&
        snapshotV1Before.amount === 350 &&
        snapshotV1Before.version === 1,
      "prior offering snapshot fixture mismatch",
    );
    const editTrace = `m14a-edit-${dialect}`;
    const edited = catalogOfferingUpsertResponseSchema.parse(
      (
        await putOffering(
          espresso.id,
          branchA.id,
          { amount: 400, currency: "USD", visible: true },
          { "x-trace-id": editTrace },
        )
      ).json,
    );
    check(edited.version === 2, "edited offering version mismatch");
    const publicAAfter = catalogPublicResponseSchema.parse(
      (await req(base, `/api/v1/public/catalog?location=${branchA.id}&locale=en`)).json,
    );
    const espressoAfter = publicAAfter.categories
      .flatMap((category) => category.items)
      .find((item) => item.serviceId === espresso.id);
    const publicBAfter = catalogPublicResponseSchema.parse(
      (await req(base, `/api/v1/public/catalog?location=${branchB.id}&locale=en`)).json,
    );
    const espressoBAfter = publicBAfter.categories
      .flatMap((category) => category.items)
      .find((item) => item.serviceId === espresso.id);
    const historyAfter = catalogOfferingHistoryResponseSchema.parse(
      (
        await req(base, `/api/v1/catalog/services/${espresso.id}/offerings/${branchA.id}/history`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    const snapshotV1After = catalogOfferingSnapshotResponseSchema.parse(
      (
        await req(
          base,
          `/api/v1/catalog/services/${espresso.id}/offerings/${branchA.id}/versions/1`,
          { cookie: ownerCookie },
        )
      ).json,
    ).snapshot;
    const snapshotV2 = catalogOfferingSnapshotResponseSchema.parse(
      (
        await req(
          base,
          `/api/v1/catalog/services/${espresso.id}/offerings/${branchA.id}/versions/2`,
          { cookie: ownerCookie },
        )
      ).json,
    ).snapshot;
    check(
      espressoAfter?.price.amount === 400 &&
        espressoAfter.price.display === "USD 4.00" &&
        espressoAfter.price.offeringVersion === 2 &&
        espressoBAfter?.price.amount === 425 &&
        historyAfter.entries.length === 2 &&
        historyAfter.entries.map((entry) => entry.version).join(",") === "1,2" &&
        historyAfter.entries.map((entry) => entry.amount).join(",") === "350,400" &&
        snapshotV1After.amount === 350 &&
        snapshotV1After.recordedAt === snapshotV1Before.recordedAt &&
        snapshotV2.amount === 400 &&
        snapshotV2.version === 2,
      "price edit/history snapshot mismatch",
    );
    pass(
      `M14-1/3 ${dialect}: branches showed 350 vs 425 then edited 400 with history v1 snapshot 350 unchanged; fixed/starting/free/quote distinct; no booking actions; missing consultation offering surfaced`,
    );

    // M14-2: package cycle rejection.
    const line1 = catalogPackageLineResponseSchema.parse(
      (
        await req(base, `/api/v1/catalog/services/${brunch.id}/package-lines`, {
          method: "POST",
          cookie: ownerCookie,
          body: { itemServiceId: deluxe.id, units: 1 },
        })
      ).json,
    ).line;
    check(
      line1.packageServiceId === brunch.id &&
        line1.itemServiceId === deluxe.id &&
        line1.units === 1,
      "package line create mismatch",
    );
    const cycle = await req(base, `/api/v1/catalog/services/${deluxe.id}/package-lines`, {
      method: "POST",
      cookie: ownerCookie,
      body: { itemServiceId: brunch.id, units: 1 },
    });
    expectError(cycle, 409, "CATALOG_PACKAGE_CYCLE");
    check(
      cycle.text.includes("Deluxe -> Brunch -> Deluxe"),
      `package cycle path missing: ${cycle.text}`,
    );
    const selfCycle = await req(base, `/api/v1/catalog/services/${brunch.id}/package-lines`, {
      method: "POST",
      cookie: ownerCookie,
      body: { itemServiceId: brunch.id, units: 1 },
    });
    expectError(selfCycle, 409, "CATALOG_PACKAGE_CYCLE");
    check(
      selfCycle.text.includes("Brunch -> Brunch"),
      `self cycle path missing: ${selfCycle.text}`,
    );
    const lineCount = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM catalog_package_line",
    );
    check(Number(lineCount[0]?.count) === 1, "rejected package cycle left rows");
    const brunchDetail = catalogServiceDetailResponseSchema.parse(
      (await req(base, `/api/v1/catalog/services/${brunch.id}`, { cookie: ownerCookie })).json,
    );
    const extraSave = catalogExtraResponseSchema.parse(
      (
        await req(base, `/api/v1/catalog/services/${espresso.id}/extras`, {
          method: "POST",
          cookie: ownerCookie,
          body: { name: "Extra shot", price: 50, minutes: 1, limit: 2 },
        })
      ).json,
    ).extra;
    const espressoDetail = catalogServiceDetailResponseSchema.parse(
      (await req(base, `/api/v1/catalog/services/${espresso.id}`, { cookie: ownerCookie })).json,
    );
    check(
      brunchDetail.packageLines.length === 1 &&
        brunchDetail.packageLines[0]?.itemServiceId === deluxe.id &&
        extraSave.name === "Extra shot" &&
        extraSave.price === 50 &&
        extraSave.minutes === 1 &&
        extraSave.limit === 2 &&
        espressoDetail.extras.length === 1 &&
        espressoDetail.extras[0]?.id === extraSave.id &&
        espressoDetail.offerings.length === 2,
      "package/extra detail mismatch",
    );
    pass(
      `M14-2 ${dialect}: package cycle Deluxe->Brunch->Deluxe and self-cycle rejected with paths; one valid line and one extra stored`,
    );

    // Audit/outbox/DB evidence.
    const auditRows = await inspector.query<{ action: string; trace: string; change: unknown }>(
      "SELECT action, trace, change FROM audit WHERE action LIKE 'catalog.%' OR action = 'offering.changed'",
    );
    const offeringAudits = auditRows.filter((row) => row.action === "offering.changed");
    const auditText = auditRows.map((row) => JSON.stringify(parseJson(row.change))).join(" ");
    check(
      offeringAudits.length === 8 &&
        offeringAudits.some((row) => row.trace === editTrace) &&
        auditRows.some((row) => row.action === "catalog.category.created") &&
        auditRows.some((row) => row.action === "catalog.service.created") &&
        auditRows.some((row) => row.action === "catalog.package_line.created") &&
        auditRows.some((row) => row.action === "catalog.extra.created") &&
        !auditText.includes("Tasting Menu") &&
        !auditText.includes("Espresso"),
      `catalog audit mismatch: offering=${offeringAudits.length}`,
    );
    const outboxRows = await inspector.query<{
      aggregate_id: string;
      event_version: number | string;
      stream_sequence: number | string;
      trace: string;
      payload: unknown;
    }>(
      "SELECT aggregate_id, event_version, stream_sequence, trace, payload FROM outbox WHERE event_type = 'offering.changed' AND aggregate_type = 'catalog_offering'",
    );
    check(
      outboxRows.length === 8 &&
        outboxRows.every((row) => Number(row.event_version) === 1) &&
        outboxRows.some(
          (row) =>
            row.aggregate_id === `${espresso.id}:${branchA.id}` &&
            Number(row.stream_sequence) === 2 &&
            row.trace === editTrace &&
            (parseJson(row.payload) as Record<string, unknown>).version === 2 &&
            (parseJson(row.payload) as Record<string, unknown>).serviceId === espresso.id &&
            (parseJson(row.payload) as Record<string, unknown>).locationId === branchA.id,
        ) &&
        outboxRows.every((row) => Number(row.stream_sequence) >= 1),
      `offering.changed outbox mismatch: ${JSON.stringify(outboxRows.slice(0, 2))}`,
    );
    const dbCounts = await inspector.query<{
      categories: number | string;
      services: number | string;
      offerings: number | string;
      history: number | string;
      lines: number | string;
      extras: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM catalog_category) AS categories, (SELECT COUNT(*) FROM catalog_service) AS services, (SELECT COUNT(*) FROM catalog_offering) AS offerings, (SELECT COUNT(*) FROM catalog_offering_history) AS history, (SELECT COUNT(*) FROM catalog_package_line) AS lines, (SELECT COUNT(*) FROM catalog_extra) AS extras",
    );
    check(
      Number(dbCounts[0]?.categories) === 3 &&
        Number(dbCounts[0]?.services) === 7 &&
        Number(dbCounts[0]?.offerings) === 7 &&
        Number(dbCounts[0]?.history) === 8 &&
        Number(dbCounts[0]?.lines) === 1 &&
        Number(dbCounts[0]?.extras) === 1,
      `catalog DB counts mismatch: ${JSON.stringify(dbCounts[0])}`,
    );
    pass(`M14.A ${dialect}: offering.changed outbox/audit traces and DB table counts verified`);

    // Restart persistence.
    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const reloadedA = catalogPublicResponseSchema.parse(
      (await req(base, `/api/v1/public/catalog?location=${branchA.id}&locale=en`)).json,
    );
    const reloadedEspresso = reloadedA.categories
      .flatMap((category) => category.items)
      .find((item) => item.serviceId === espresso.id);
    const reloadedHistory = catalogOfferingHistoryResponseSchema.parse(
      (
        await req(base, `/api/v1/catalog/services/${espresso.id}/offerings/${branchA.id}/history`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    const reloadedCycle = await req(base, `/api/v1/catalog/services/${deluxe.id}/package-lines`, {
      method: "POST",
      cookie: ownerCookie,
      body: { itemServiceId: brunch.id, units: 1 },
    });
    check(
      reloadedEspresso?.price.amount === 400 &&
        reloadedEspresso.price.offeringVersion === 2 &&
        reloadedHistory.entries.length === 2 &&
        reloadedHistory.entries[0]?.amount === 350 &&
        reloadedHistory.entries[1]?.amount === 400 &&
        reloadedCycle.status === 409,
      "catalog prices/history/cycle guard did not persist after restart",
    );
    pass(
      `M14.A ${dialect}: branch price, offering history snapshots and package cycle guard persisted after restart`,
    );
  } finally {
    await server.stop();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M14.A checks passed\n");
} catch (error) {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(`FAIL: ${message}\n`);
  process.exitCode = 1;
} finally {
  for (const name of createdDatabases) {
    try {
      await adminPool.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    } catch {
      // best effort
    }
  }
  await adminPool.end().catch(() => undefined);
  rmSync(workDir, { recursive: true, force: true });
  for (const path of cleanupPaths) {
    for (const suffix of ["", "-wal", "-shm"]) rmSync(`${path}${suffix}`, { force: true });
  }
}
