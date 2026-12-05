/**
 * Wake-on-LAN module unit tests (src/modules/wake/index.js).
 *
 * The module under test launches external binaries (`wakeonlan`, `ssh`)
 * through `spawnSync`, imported directly from `node:child_process`.
 * The fake is installed with `mock.method` on the builtin module and
 * propagated to the live ESM bindings via `syncBuiltinESMExports()`.
 * `setTimeout` and `Date.now` are mocked too so `verifyWake` polling
 * loops resolve immediately on a virtual clock instead of waiting for
 * real timers.
 *
 * No real network call is ever made: both binaries are faked.
 */

import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { afterEach, beforeEach, mock, test } from "node:test";

import { verifyWake, wakeHost } from "../index.js";

/**
 * Recorded spawnSync calls.
 * @type {Array<{ cmd: string, args: string[] }>}
 */
let calls;

/**
 * Minimal shape of the spawnSync result returned by the fakes.
 * @typedef {{ status: number | null, stdout: string, stderr: string, error?: Error & { code?: string } }} FakeSpawnResult
 */

/**
 * Per-test spawnSync fake; replaced by tests that need custom responses.
 * @type {((cmd?: string, args?: string[]) => FakeSpawnResult) | undefined}
 */
let fake;

/**
 * Virtual clock advanced by the mocked timer.
 * @type {number}
 */
let virtualNow;

beforeEach(() => {
  calls = [];
  virtualNow = 0;
  fake = (cmd = "", args = []) => {
    calls.push({ cmd, args });
    if (cmd === "wakeonlan") return { status: 0, stdout: "", stderr: "" };
    if (cmd === "ssh") return { status: 0, stdout: "", stderr: "" };
    throw new Error(`command not expected: ${cmd}`);
  };
  // Advance the virtual clock and run the callback right away, so polling
  // loops terminate without real waiting.
  /** @type {(callback: () => void, ms?: number) => number} */
  const fakeSetTimeout = (callback, ms = 0) => {
    virtualNow += ms;
    queueMicrotask(callback);
    return 0;
  };
  mock.method(globalThis, "setTimeout", fakeSetTimeout);
  mock.method(Date, "now", () => virtualNow);
  mock.method(childProcess, "spawnSync", fake);
  syncBuiltinESMExports(); // propagates the fake to `import { spawnSync }`
});

afterEach(() => {
  mock.restoreAll();
  syncBuiltinESMExports(); // restores the original bindings
});

/**
 * Replace the default fake with a custom one, keeping the call recorder.
 * @param {(cmd: string, args?: string[]) => FakeSpawnResult} responder
 */
function useFake(responder) {
  fake = (cmd = "", args = []) => {
    calls.push({ cmd, args });
    return responder(cmd, args);
  };
  mock.method(childProcess, "spawnSync", fake);
  syncBuiltinESMExports();
}

/* ------------------------------------------------------------------------- */
/* wakeHost                                                                  */
/* ------------------------------------------------------------------------- */

test("wakeHost sends the magic packet with the broadcast and MAC", async () => {
  const result = await wakeHost({
    mac: "AA:BB:CC:DD:EE:FF",
    broadcast: "192.168.0.255",
  });

  assert.equal(result.success, true);
  assert.equal(result.error, undefined);
  assert.deepEqual(calls, [
    { cmd: "wakeonlan", args: ["-o", "192.168.0.255", "AA:BB:CC:DD:EE:FF"] },
  ]);
});

test("wakeHost falls back to the WOL_BROADCAST environment variable", async () => {
  const previous = process.env.WOL_BROADCAST;
  process.env.WOL_BROADCAST = "10.0.0.255";
  try {
    const result = await wakeHost({ mac: "AA:BB:CC:DD:EE:FF" });

    assert.equal(result.success, true);
    assert.deepEqual(calls, [
      { cmd: "wakeonlan", args: ["-o", "10.0.0.255", "AA:BB:CC:DD:EE:FF"] },
    ]);
  } finally {
    if (previous === undefined) delete process.env.WOL_BROADCAST;
    else process.env.WOL_BROADCAST = previous;
  }
});

test("wakeHost reports when wakeonlan is missing from PATH", async () => {
  useFake(() => {
    return {
      status: null,
      stdout: "",
      stderr: "",
      error: Object.assign(new Error("spawn wakeonlan ENOENT"), { code: "ENOENT" }),
    };
  });

  const result = await wakeHost({ mac: "AA:BB:CC:DD:EE:FF" });

  assert.equal(result.success, false);
  assert.equal(result.error, "wakeonlan not found on PATH");
});

test("wakeHost reports the exit status and stderr on failure", async () => {
  useFake(() => ({ status: 2, stdout: "", stderr: "host unreachable" }));

  const result = await wakeHost({ mac: "AA:BB:CC:DD:EE:FF" });

  assert.equal(result.success, false);
  assert.equal(result.error, "wakeonlan failed (exit 2): host unreachable");
});

/* ------------------------------------------------------------------------- */
/* verifyWake                                                                */
/* ------------------------------------------------------------------------- */

test("verifyWake succeeds when SSH responds", async () => {
  const result = await verifyWake({ host: "remote-host" });

  assert.equal(result.success, true);
  assert.deepEqual(calls, [
    {
      cmd: "ssh",
      args: [
        "-o",
        "ConnectTimeout=5",
        "-o",
        "StrictHostKeyChecking=accept-new",
        "remote-host",
        "echo",
      ],
    },
  ]);
});

test("verifyWake retries until SSH responds", async () => {
  let attempts = 0;
  useFake(() => {
    attempts += 1;
    return { status: attempts === 1 ? 1 : 0, stdout: "", stderr: "" };
  });

  const result = await verifyWake({ host: "remote-host" });

  assert.equal(result.success, true);
  assert.equal(attempts, 2);
});

test("verifyWake reports the host unreachable after the timeout", async () => {
  useFake(() => ({ status: 1, stdout: "", stderr: "" }));

  const result = await verifyWake({ host: "remote-host", timeout: 1000 });

  assert.equal(result.success, false);
  assert.equal(result.error, "host unreachable");
  assert.ok(
    calls.every((call) => call.cmd === "ssh"),
    "only ssh probes are issued",
  );
  assert.ok(calls.length > 1, "the host is probed repeatedly before giving up");
});
