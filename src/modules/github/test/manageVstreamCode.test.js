import assert from "node:assert/strict";
import test from "node:test";

import { run } from "../manageVstreamCode.js";

/**
 * Run `fn` while capturing `console.log` output.
 *
 * @template T
 * @param {() => Promise<T>} fn
 * @returns {Promise<{ code: T, logs: string[] }>} Returned value and captured logs.
 */
async function captureLogs(fn) {
  /** @type {string[]} */ const logs = [];
  const original = console.log;
  console.log = (...args) => {
    logs.push(args.join(" "));
  };
  try {
    const code = await fn();
    return { code, logs };
  } finally {
    console.log = original;
  }
}

test("run() with --help exits 0 and prints the usage", async () => {
  const { code, logs } = await captureLogs(() => run(["--help"]));
  assert.equal(code, 0);
  const output = logs.join("\n");
  for (const option of ["--pull", "--getOld", "--hasChanged", "--save", "--all"]) {
    assert.ok(output.includes(option), `help mentions ${option}`);
  }
});

test("run() with -h exits 0 and prints the usage", async () => {
  const { code, logs } = await captureLogs(() => run(["-h"]));
  assert.equal(code, 0);
  assert.ok(logs.join("\n").includes("Usage:"));
});

test("run() with no action exits 0 and prints the usage", async () => {
  const { code, logs } = await captureLogs(() => run([]));
  assert.equal(code, 0);
  assert.ok(logs.join("\n").includes("Usage:"));
});

test("run() dispatches each action (stubs exit 0)", async () => {
  for (const action of ["--pull", "--getOld", "--hasChanged", "--save"]) {
    assert.equal(await run([action]), 0, action);
  }
});

test("run() with --all chains the four actions and exits 0", async () => {
  assert.equal(await run(["--all"]), 0);
});

test("run() accepts combined actions", async () => {
  assert.equal(await run(["--pull", "--save"]), 0);
});

test("run() rejects on an unknown option", async () => {
  await assert.rejects(() => run(["--unknown"]), TypeError);
});
