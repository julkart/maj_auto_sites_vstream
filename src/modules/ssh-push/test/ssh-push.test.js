/**
 * ssh-push unit tests.
 *
 * The module under test launches external binaries (`wakeonlan`, `ssh`,
 * `scp`) through `spawnSync`, imported directly from `node:child_process`.
 * The fake is installed with `mock.method` on the builtin module and
 * propagated to the live ESM bindings via `syncBuiltinESMExports()`.
 * `setTimeout` and `Date.now` are mocked too so `verifyWake` polling
 * loops resolve immediately on a virtual clock instead of waiting for
 * real timers.
 */

import assert from "node:assert/strict";
import childProcess from "node:child_process";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, mock, test } from "node:test";

import {
  checkAndRotateRemoteFile,
  copyToRemote,
  EXIT,
  pushSitesFile,
  verifyWake,
  wakeHost,
} from "../index.js";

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
 * @type {((cmd?: string, args?: string[], options?: object) => FakeSpawnResult) | undefined}
 */
let fake;

/**
 * Virtual clock advanced by the mocked timer.
 * @type {number}
 */
let virtualNow;

/**
 * Per-test staged source file: a real file at a real path, created per test.
 * @type {string}
 */
let src;

/**
 * Directory holding the staged source (also used as the "not a regular file" case).
 * @type {string}
 */
let srcDir;

beforeEach(async () => {
  calls = [];
  virtualNow = 0;
  srcDir = await fs.mkdtemp(`${os.tmpdir()}/ssh-push-test-`);
  src = path.join(srcDir, "sites.json");
  await fs.writeFile(src, "{}");
  fake = (cmd = "", args = []) => {
    calls.push({ cmd, args });
    if (cmd === "wakeonlan") return { status: 0, stdout: "", stderr: "" };
    if (cmd === "ssh") return { status: 0, stdout: "", stderr: "" };
    if (cmd === "scp") return { status: 0, stdout: "", stderr: "" };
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

afterEach(async () => {
  mock.restoreAll();
  syncBuiltinESMExports(); // restores the original bindings
  await fs.rm(srcDir, { recursive: true, force: true });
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

/* ------------------------------------------------------------------------- */
/* checkAndRotateRemoteFile                                                  */
/* ------------------------------------------------------------------------- */

test("checkAndRotateRemoteFile succeeds without rotating when the file is absent", async () => {
  useFake(() => ({ status: 1, stdout: "", stderr: "No such file or directory" }));

  const result = await checkAndRotateRemoteFile({
    host: "remote-host",
    dest: "/var/home/user",
    filename: "sites.json",
  });

  assert.equal(result.success, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.cmd, "ssh");
  assert.equal(calls[0]?.args[4], "remote-host");
  assert.equal(calls[0]?.args[5], "ls -la /var/home/user/sites.json");
});

test("checkAndRotateRemoteFile rotates an existing remote file", async () => {
  const result = await checkAndRotateRemoteFile({
    host: "remote-host",
    dest: "/var/home/user",
    filename: "sites.json",
  });

  assert.equal(result.success, true);
  assert.equal(calls.length, 2);
  assert.match(
    calls[1]?.args[5] ?? "",
    /^mv "\/var\/home\/user\/sites\.json" "\/var\/home\/user\/sites\.json\.\d{4}-\d{2}-\d{2}T\d{3}"$/,
  );
});

test("checkAndRotateRemoteFile reports a failure when the rotation fails", async () => {
  let attempts = 0;
  useFake(() => {
    attempts += 1;
    // The first call is the `ls` probe (file exists), the second is the `mv`.
    return { status: attempts === 1 ? 0 : 1, stdout: "", stderr: "cannot move" };
  });

  const result = await checkAndRotateRemoteFile({
    host: "remote-host",
    dest: "/var/home/user",
    filename: "sites.json",
  });

  assert.equal(result.success, false);
  assert.equal(result.error, "write impossible");
  assert.equal(calls.length, 2);
});

/* ------------------------------------------------------------------------- */
/* copyToRemote                                                              */
/* ------------------------------------------------------------------------- */

test("copyToRemote copies the source file to the remote destination", async () => {
  const result = await copyToRemote({
    src,
    host: "remote-host",
    dest: "/var/home/user",
    filename: "sites.json",
  });

  assert.equal(result.success, true);
  assert.deepEqual(calls, [
    {
      cmd: "scp",
      args: [
        "-o",
        "ConnectTimeout=5",
        "-o",
        "StrictHostKeyChecking=accept-new",
        src,
        "remote-host:/var/home/user/sites.json",
      ],
    },
  ]);
});

test("copyToRemote reports the stderr message when SCP fails", async () => {
  useFake(() => ({ status: 1, stdout: "", stderr: "scp: transfer failed" }));

  const result = await copyToRemote({
    src,
    host: "remote-host",
    dest: "/var/home/user",
    filename: "sites.json",
  });

  assert.equal(result.success, false);
  assert.equal(result.error, "SCP failed: scp: transfer failed");
});

test("copyToRemote fails when the local source is missing", async () => {
  const missing = path.join(srcDir, "missing.json");

  const result = await copyToRemote({
    src: missing,
    host: "remote-host",
    dest: "/var/home/user",
    filename: "sites.json",
  });

  assert.equal(result.success, false);
  assert.match(result.error ?? "", /local source not found/);
  assert.equal(calls.length, 0, "no scp call is attempted");
});

test("copyToRemote fails when the local source is not a regular file", async () => {
  const result = await copyToRemote({
    src: srcDir,
    host: "remote-host",
    dest: "/var/home/user",
    filename: "sites.json",
  });

  assert.equal(result.success, false);
  assert.equal(result.error, `${srcDir} is not a regular file`);
  assert.equal(calls.length, 0, "no scp call is attempted");
});

/* ------------------------------------------------------------------------- */
/* pushSitesFile — full workflow orchestration                               */
/* ------------------------------------------------------------------------- */

test("pushSitesFile completes wake, verify, rotation and copy", async () => {
  const result = await pushSitesFile({
    mac: "AA:BB:CC:DD:EE:FF",
    host: "remote-host",
    src,
    dest: "/var/home/user",
    filename: "sites.json",
  });

  assert.equal(result.code, EXIT.OK);
  assert.deepEqual(
    calls.map((call) => call.cmd),
    ["wakeonlan", "ssh", "ssh", "ssh", "scp"],
  );
});

test("pushSitesFile aborts when wakeonlan is missing", async () => {
  useFake(() => {
    return {
      status: null,
      stdout: "",
      stderr: "",
      error: Object.assign(new Error("spawn wakeonlan ENOENT"), { code: "ENOENT" }),
    };
  });

  const result = await pushSitesFile({
    mac: "AA:BB:CC:DD:EE:FF",
    host: "remote-host",
    src,
    dest: "/var/home/user",
    filename: "sites.json",
  });

  assert.equal(result.code, EXIT.ERROR);
  assert.equal(result.error, "wakeonlan not found on PATH");
  assert.deepEqual(
    calls.map((call) => call.cmd),
    ["wakeonlan"],
  );
});

test("pushSitesFile aborts when the host stays unreachable", async () => {
  useFake((cmd) => {
    if (cmd === "wakeonlan") return { status: 0, stdout: "", stderr: "" };
    return { status: 1, stdout: "", stderr: "" };
  });

  const result = await pushSitesFile({
    mac: "AA:BB:CC:DD:EE:FF",
    host: "remote-host",
    src,
    dest: "/var/home/user",
    filename: "sites.json",
  });

  assert.equal(result.code, EXIT.ERROR);
  assert.equal(result.error, "host unreachable");
  assert.ok(
    calls.every((call) => call.cmd !== "scp"),
    "the copy step is never reached",
  );
});

test("pushSitesFile aborts when the remote rotation fails", async () => {
  let sshCalls = 0;
  useFake((cmd) => {
    if (cmd === "wakeonlan") return { status: 0, stdout: "", stderr: "" };
    if (cmd === "ssh") {
      sshCalls += 1;
      // 1st call: verifyWake probe (ok), 2nd: `ls` probe (file exists), 3rd: `mv` (fails).
      return { status: sshCalls === 3 ? 1 : 0, stdout: "", stderr: "cannot move" };
    }
    return { status: 0, stdout: "", stderr: "" };
  });

  const result = await pushSitesFile({
    mac: "AA:BB:CC:DD:EE:FF",
    host: "remote-host",
    src,
    dest: "/var/home/user",
    filename: "sites.json",
  });

  assert.equal(result.code, EXIT.ERROR);
  assert.equal(result.error, "write impossible");
  assert.ok(
    calls.every((call) => call.cmd !== "scp"),
    "the copy step is never reached",
  );
});

test("pushSitesFile aborts when the SCP copy fails", async () => {
  useFake((cmd) => {
    if (cmd === "scp") return { status: 1, stdout: "", stderr: "scp: transfer failed" };
    return { status: 0, stdout: "", stderr: "" };
  });

  const result = await pushSitesFile({
    mac: "AA:BB:CC:DD:EE:FF",
    host: "remote-host",
    src,
    dest: "/var/home/user",
    filename: "sites.json",
  });

  assert.equal(result.code, EXIT.ERROR);
  assert.equal(result.error, "SCP failed: scp: transfer failed");
});

/* ------------------------------------------------------------------------- */
/* EXIT constants                                                            */
/* ------------------------------------------------------------------------- */

test("EXIT constants export the expected values", () => {
  assert.equal(EXIT.OK, 0);
  assert.equal(EXIT.ERROR, 1);
});
