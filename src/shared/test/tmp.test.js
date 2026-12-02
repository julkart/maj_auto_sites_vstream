import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  dataDir,
  ensureDataDir,
  ensureSavedDir,
  ensureSavedFile,
  removeDataFile,
  removeSavedFile,
  savedDir,
} from "../tmp.js";

test("dataDir() is based on the system temporary directory", () => {
  assert.equal(dataDir(), path.join(os.tmpdir(), ".data"));
});

test("ensureDataDir() creates a readable and writable directory", async () => {
  const dir = await ensureDataDir();
  assert.equal(dir, path.join(os.tmpdir(), ".data"));
  const stat = await fs.stat(dir);
  assert.ok(stat.isDirectory());
  await fs.access(dir, fs.constants.R_OK | fs.constants.W_OK);
});

test("removeDataFile() removes a staged file", async () => {
  const dir = await ensureDataDir();
  const file = path.join(dir, "removeDataFile-test.json");
  await fs.writeFile(file, "stale");
  await removeDataFile("removeDataFile-test.json");
  await assert.rejects(() => fs.access(file), { code: "ENOENT" });
});

test("removeDataFile() is silent when the file is missing", async () => {
  await removeDataFile("removeDataFile-missing-test.json");
});

test("savedDir() is the saved/ directory at the project root", () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  assert.equal(savedDir(), path.join(root, "saved"));
});

test("ensureSavedDir() creates a readable and writable directory", async () => {
  const dir = await ensureSavedDir();
  assert.equal(dir, savedDir());
  const stat = await fs.stat(dir);
  assert.ok(stat.isDirectory());
  await fs.access(dir, fs.constants.R_OK | fs.constants.W_OK);
});

test("ensureSavedFile() creates an empty file when it is missing", async () => {
  const file = path.join(savedDir(), "ensureSavedFile-test.json");
  try {
    await ensureSavedFile("ensureSavedFile-test.json");
    const content = await fs.readFile(file, "utf8");
    assert.equal(content, "");
  } finally {
    await removeSavedFile("ensureSavedFile-test.json");
  }
});

test("ensureSavedFile() leaves an existing file untouched", async () => {
  const dir = await ensureSavedDir();
  const file = path.join(dir, "ensureSavedFile-existing-test.json");
  await fs.writeFile(file, "keep me");
  try {
    await ensureSavedFile("ensureSavedFile-existing-test.json");
    assert.equal(await fs.readFile(file, "utf8"), "keep me");
  } finally {
    await removeSavedFile("ensureSavedFile-existing-test.json");
  }
});

test("removeSavedFile() removes a backup file", async () => {
  const dir = await ensureSavedDir();
  const file = path.join(dir, "removeSavedFile-test.json");
  await fs.writeFile(file, "stale");
  await removeSavedFile("removeSavedFile-test.json");
  await assert.rejects(() => fs.access(file), { code: "ENOENT" });
});

test("removeSavedFile() is silent when the file is missing", async () => {
  await removeSavedFile("removeSavedFile-missing-test.json");
});
