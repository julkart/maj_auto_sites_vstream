import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { dataDir, ensureDataDir } from "../tmp.js";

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
