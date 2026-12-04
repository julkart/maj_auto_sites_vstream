import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { dataDir, ensureDataDir, removeDataFile } from "../tmp.js";

test("dataDir() is based on the system temporary directory", () => {
  assert.equal(dataDir(), path.join(os.tmpdir(), ".vstream"));
});

test("ensureDataDir() creates a readable and writable directory", async () => {
  const dir = await ensureDataDir();
  assert.equal(dir, path.join(os.tmpdir(), ".vstream"));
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
