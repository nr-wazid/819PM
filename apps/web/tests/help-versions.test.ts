import type { HelpGuideRecord } from "@sbp/database";
import { describe, expect, it } from "vitest";
import { matchesReleaseRange, selectActiveGuides } from "../src/help";

function guide(
  key: string,
  version: number,
  releaseRange: string,
  title = `${key} v${version}`,
): HelpGuideRecord {
  return {
    key,
    version,
    title,
    steps: [],
    requires: { modules: [], abilities: [] },
    releaseRange,
    createdAt: 0,
  };
}

describe("M61.B versioned help guides", () => {
  it("matches release ranges against the platform version", () => {
    expect(matchesReleaseRange("*", "1.0.0")).toBe(true);
    expect(matchesReleaseRange("1.0.0", "1.0.0")).toBe(true);
    expect(matchesReleaseRange(">=2.0.0", "1.0.0")).toBe(false);
    expect(matchesReleaseRange(">=1.0.0", "1.0.0")).toBe(true);
    expect(matchesReleaseRange("<=1.0.0", "1.0.0")).toBe(true);
    expect(matchesReleaseRange(">1.0.0", "1.0.0")).toBe(false);
    expect(matchesReleaseRange("<2.0.0", "1.0.0")).toBe(true);
    expect(matchesReleaseRange("1.0.0..2.0.0", "1.0.0")).toBe(true);
    expect(matchesReleaseRange("1.1.0..2.0.0", "1.0.0")).toBe(false);
  });

  it("selects the highest release-compatible version per key", () => {
    const records = [
      guide("publish-release", 3, ">=2.0.0"),
      guide("publish-release", 2, ">=1.1.0"),
      guide("publish-release", 1, "*"),
      guide("restore-backups", 1, "*"),
    ];
    const active = selectActiveGuides(records);
    expect(active.map((record) => `${record.key}@${record.version}`)).toEqual([
      "publish-release@1",
      "restore-backups@1",
    ]);
  });

  it("keeps the first compatible version and skips later duplicates", () => {
    const records = [
      guide("receive-booking", 2, "*", "first"),
      guide("receive-booking", 1, "*", "second"),
      guide("future-only", 1, ">=2.0.0"),
    ];
    const active = selectActiveGuides(records);
    expect(active).toHaveLength(1);
    expect(active[0]?.title).toBe("first");
  });
});
