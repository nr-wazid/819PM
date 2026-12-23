import { gunzipSync, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  buildBackupArchive,
  decryptBackupArchive,
  encryptBackupArchive,
  parseBackupArchive,
} from "../src/backup-offsite";
import { sha256HexBytes } from "../src/media";

describe("off-host backup archive encryption", () => {
  const databaseBytes = new TextEncoder().encode("SQLite format 3\u0000example database");
  const objectBytes = new TextEncoder().encode("sample private media bytes");
  const manifest = {
    manifestVersion: 1,
    backupId: "backup-example",
    kind: "disaster",
    destinationRef: "example",
    dialect: "sqlite",
    schemaVersion: "55",
    cutoffAt: 100,
    createdAt: 100,
    recoveryKeyRef: "env:BACKUP_RECOVERY_KEY",
    database: {
      file: "database.sqlite",
      format: "sqlite-vacuum-into",
      digest: sha256HexBytes(databaseBytes),
      bytes: databaseBytes.byteLength,
      schemaJournal: [],
    },
    objects: [
      {
        blobKey: "media/private.png",
        digest: sha256HexBytes(objectBytes),
        size: objectBytes.byteLength,
        contentType: "image/png",
        fileRef: "objects/private.bin",
      },
    ],
    counts: { installation: 1 },
    configVersions: {},
  };

  function archive(): Uint8Array {
    return buildBackupArchive({
      backupId: "backup-example",
      manifest,
      databaseFile: "database.sqlite",
      databaseBytes,
      objects: [
        {
          blobKey: "media/private.png",
          digest: sha256HexBytes(objectBytes),
          size: objectBytes.byteLength,
          fileRef: "objects/private.bin",
          bytes: objectBytes,
        },
      ],
    });
  }

  it("round-trips archive encryption with authenticated key binding", () => {
    const plaintext = archive();
    const encrypted = encryptBackupArchive({
      backupId: "backup-example",
      keyRef: "env:BACKUP_RECOVERY_KEY",
      secret: "separate-test-secret",
      plaintext,
    });
    expect(encrypted.ciphertextBytes).toBe(encrypted.plaintextBytes + 35);
    expect(Buffer.from(encrypted.encrypted).toString("latin1")).not.toContain("SQLite format 3");
    const decrypted = decryptBackupArchive({
      backupId: "backup-example",
      keyRef: "env:BACKUP_RECOVERY_KEY",
      secret: "separate-test-secret",
      encrypted: encrypted.encrypted,
    });
    expect(sha256HexBytes(decrypted)).toBe(encrypted.plaintextDigest);
    const parsed = parseBackupArchive(decrypted);
    expect(parsed.backupId).toBe("backup-example");
    expect(parsed.database.digest).toBe(sha256HexBytes(databaseBytes));
    expect(parsed.objects).toHaveLength(1);
    expect(Buffer.from(parsed.objects[0]?.bytes ?? []).toString()).toBe(
      "sample private media bytes",
    );
  });

  it("rejects tampered ciphertext and wrong context keys", () => {
    const encrypted = encryptBackupArchive({
      backupId: "backup-example",
      keyRef: "env:BACKUP_RECOVERY_KEY",
      secret: "separate-test-secret",
      plaintext: archive(),
    });
    const tampered = new Uint8Array(encrypted.encrypted);
    tampered[tampered.length - 1] = (tampered[tampered.length - 1] ?? 0) ^ 1;
    expect(() =>
      decryptBackupArchive({
        backupId: "backup-example",
        keyRef: "env:BACKUP_RECOVERY_KEY",
        secret: "separate-test-secret",
        encrypted: tampered,
      }),
    ).toThrow();
    expect(() =>
      decryptBackupArchive({
        backupId: "backup-example",
        keyRef: "env:BACKUP_RECOVERY_KEY",
        secret: "wrong-secret",
        encrypted: encrypted.encrypted,
      }),
    ).toThrow();
    expect(() =>
      decryptBackupArchive({
        backupId: "other-backup",
        keyRef: "env:BACKUP_RECOVERY_KEY",
        secret: "separate-test-secret",
        encrypted: encrypted.encrypted,
      }),
    ).toThrow();
  });

  it("detects archive object digest tampering", () => {
    const plaintext = archive();
    const parsedArchive = JSON.parse(gunzipSync(Buffer.from(plaintext)).toString("utf8")) as {
      objects: Array<{ dataBase64: string }>;
    };
    if (parsedArchive.objects[0]) {
      parsedArchive.objects[0].dataBase64 = Buffer.from("tampered bytes").toString("base64");
    }
    const tamperedArchive = new Uint8Array(
      gzipSync(Buffer.from(JSON.stringify(parsedArchive), "utf8")),
    );
    expect(() => parseBackupArchive(tamperedArchive)).toThrow();
  });
});
