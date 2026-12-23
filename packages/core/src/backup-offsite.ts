import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { sha256HexBytes } from "./media";

const MAGIC = Buffer.from("SBPOFF1", "ascii");
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

export interface BackupArchiveObject {
  readonly blobKey: string;
  readonly digest: string;
  readonly size: number;
  readonly fileRef: string;
  readonly bytes: Uint8Array;
}
export interface ParsedBackupArchive {
  readonly format: "sbp.backup.archive";
  readonly version: 1;
  readonly backupId: string;
  readonly manifest: Record<string, unknown>;
  readonly database: {
    readonly file: string;
    readonly digest: string;
    readonly bytes: number;
    readonly data: Uint8Array;
  };
  readonly objects: readonly BackupArchiveObject[];
}
export interface EncryptedBackupArchive {
  readonly encrypted: Uint8Array;
  readonly nonce: string;
  readonly plaintextDigest: string;
  readonly plaintextBytes: number;
  readonly ciphertextDigest: string;
  readonly ciphertextBytes: number;
}

export function buildBackupArchive(input: {
  readonly backupId: string;
  readonly manifest: Record<string, unknown>;
  readonly databaseFile: string;
  readonly databaseBytes: Uint8Array;
  readonly objects: readonly {
    readonly blobKey: string;
    readonly digest: string;
    readonly size: number;
    readonly fileRef: string;
    readonly bytes: Uint8Array;
  }[];
}): Uint8Array {
  if (input.backupId.length === 0) throw new Error("Backup archive requires a backup id");
  const payload = {
    format: "sbp.backup.archive",
    version: 1,
    backupId: input.backupId,
    manifest: input.manifest,
    database: {
      file: input.databaseFile,
      digest: sha256HexBytes(input.databaseBytes),
      bytes: input.databaseBytes.byteLength,
      dataBase64: Buffer.from(input.databaseBytes).toString("base64"),
    },
    objects: input.objects.map((object) => ({
      blobKey: object.blobKey,
      digest: object.digest,
      size: object.size,
      fileRef: object.fileRef,
      dataBase64: Buffer.from(object.bytes).toString("base64"),
    })),
  };
  return new Uint8Array(gzipSync(Buffer.from(JSON.stringify(payload), "utf8"), { level: 6 }));
}

function record(value: unknown, message: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(message);
  }
  return value as Record<string, unknown>;
}

export function parseBackupArchive(plaintext: Uint8Array): ParsedBackupArchive {
  let parsed: unknown;
  try {
    parsed = JSON.parse(gunzipSync(Buffer.from(plaintext)).toString("utf8"));
  } catch {
    throw new Error("Backup archive could not be decoded.");
  }
  const root = record(parsed, "Backup archive is invalid.");
  if (root.format !== "sbp.backup.archive" || root.version !== 1) {
    throw new Error("Backup archive format is unsupported.");
  }
  const backupId = typeof root.backupId === "string" ? root.backupId : "";
  if (backupId.length === 0) throw new Error("Backup archive is missing its backup id.");
  const manifest = record(root.manifest, "Backup archive manifest is invalid.");
  if (manifest.backupId !== backupId) {
    throw new Error("Backup archive manifest belongs to another backup.");
  }
  const manifestDatabase = record(
    manifest.database,
    "Backup archive manifest database metadata is invalid.",
  );
  const databaseRaw = record(root.database, "Backup archive database metadata is invalid.");
  const file = typeof databaseRaw.file === "string" ? databaseRaw.file : "";
  const digest = typeof databaseRaw.digest === "string" ? databaseRaw.digest : "";
  const bytes = typeof databaseRaw.bytes === "number" ? databaseRaw.bytes : -1;
  const dataBase64 = typeof databaseRaw.dataBase64 === "string" ? databaseRaw.dataBase64 : "";
  if (file.length === 0 || digest.length !== 64 || bytes < 0 || dataBase64.length === 0) {
    throw new Error("Backup archive database payload is invalid.");
  }
  const databaseData = new Uint8Array(Buffer.from(dataBase64, "base64"));
  if (
    databaseData.byteLength !== bytes ||
    sha256HexBytes(databaseData) !== digest ||
    manifestDatabase.digest !== digest ||
    manifestDatabase.bytes !== bytes
  ) {
    throw new Error("Backup archive database digest verification failed.");
  }
  if (!Array.isArray(root.objects) || !Array.isArray(manifest.objects)) {
    throw new Error("Backup archive object list is invalid.");
  }
  const objects: BackupArchiveObject[] = [];
  const manifestObjects = new Map<string, Record<string, unknown>>();
  for (const rawObject of manifest.objects) {
    const object = record(rawObject, "Backup archive manifest object is invalid.");
    if (
      typeof object.blobKey !== "string" ||
      typeof object.digest !== "string" ||
      typeof object.size !== "number" ||
      typeof object.fileRef !== "string"
    ) {
      throw new Error("Backup archive manifest object is invalid.");
    }
    manifestObjects.set(object.blobKey, object);
  }
  if (root.objects.length !== manifest.objects.length) {
    throw new Error("Backup archive object list does not match its manifest.");
  }
  for (const rawObject of root.objects) {
    const object = record(rawObject, "Backup archive object is invalid.");
    const blobKey = typeof object.blobKey === "string" ? object.blobKey : "";
    const expected = manifestObjects.get(blobKey);
    if (!expected) throw new Error("Backup archive contains an undeclared object.");
    const dataBase64 = typeof object.dataBase64 === "string" ? object.dataBase64 : "";
    if (dataBase64.length === 0) throw new Error("Backup archive object payload is missing.");
    const data = new Uint8Array(Buffer.from(dataBase64, "base64"));
    const objectDigest = typeof object.digest === "string" ? object.digest : "";
    const objectSize = typeof object.size === "number" ? object.size : -1;
    const objectFileRef = typeof object.fileRef === "string" ? object.fileRef : "";
    if (
      data.byteLength !== objectSize ||
      sha256HexBytes(data) !== objectDigest ||
      expected.digest !== objectDigest ||
      expected.size !== objectSize ||
      expected.fileRef !== objectFileRef
    ) {
      throw new Error("Backup archive object digest verification failed.");
    }
    objects.push({
      blobKey,
      digest: objectDigest,
      size: objectSize,
      fileRef: objectFileRef,
      bytes: data,
    });
  }
  return {
    format: "sbp.backup.archive",
    version: 1,
    backupId,
    manifest,
    database: { file, digest, bytes, data: databaseData },
    objects,
  };
}

function deriveKey(secret: string, keyRef: string, backupId: string): Buffer {
  if (secret.trim().length === 0) throw new Error("Recovery secret is required.");
  return scryptSync(secret, `sbp-offsite:v1:${keyRef}:${backupId}`, 32);
}
function aad(keyRef: string, backupId: string): Buffer {
  return Buffer.from(`${keyRef}\u0000${backupId}\u0000v1`, "utf8");
}

export function encryptBackupArchive(input: {
  readonly backupId: string;
  readonly keyRef: string;
  readonly secret: string;
  readonly plaintext: Uint8Array;
}): EncryptedBackupArchive {
  const key = deriveKey(input.secret, input.keyRef, input.backupId);
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(aad(input.keyRef, input.backupId));
  const ciphertext = Buffer.concat([cipher.update(Buffer.from(input.plaintext)), cipher.final()]);
  const tag = cipher.getAuthTag();
  const encrypted = Buffer.concat([MAGIC, nonce, tag, ciphertext]);
  return {
    encrypted: new Uint8Array(encrypted),
    nonce: nonce.toString("hex"),
    plaintextDigest: sha256HexBytes(input.plaintext),
    plaintextBytes: input.plaintext.byteLength,
    ciphertextDigest: sha256HexBytes(encrypted),
    ciphertextBytes: encrypted.byteLength,
  };
}

export function decryptBackupArchive(input: {
  readonly backupId: string;
  readonly keyRef: string;
  readonly secret: string;
  readonly encrypted: Uint8Array;
}): Uint8Array {
  const buffer = Buffer.from(input.encrypted);
  if (
    buffer.byteLength < MAGIC.byteLength + NONCE_BYTES + TAG_BYTES + 1 ||
    !buffer.subarray(0, MAGIC.byteLength).equals(MAGIC)
  ) {
    throw new Error("Backup copy header is invalid.");
  }
  const nonceStart = MAGIC.byteLength;
  const tagStart = nonceStart + NONCE_BYTES;
  const dataStart = tagStart + TAG_BYTES;
  const nonce = buffer.subarray(nonceStart, tagStart);
  const tag = buffer.subarray(tagStart, dataStart);
  const ciphertext = buffer.subarray(dataStart);
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      deriveKey(input.secret, input.keyRef, input.backupId),
      nonce,
    );
    decipher.setAAD(aad(input.keyRef, input.backupId));
    decipher.setAuthTag(tag);
    return new Uint8Array(Buffer.concat([decipher.update(ciphertext), decipher.final()]));
  } catch {
    throw new Error("Backup copy could not be decrypted with the referenced key.");
  }
}
