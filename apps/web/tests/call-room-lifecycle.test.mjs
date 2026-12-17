import assert from "node:assert/strict";
import test from "node:test";
import { createCallRoomDiagnostics, createCallRoomLane } from "../src/lib/call-room-lifecycle.ts";

test("Strict Mode effect replay starts one room and rejoin waits for disposal", async () => {
  const schedule = createCallRoomLane();
  const calls = [];
  let finish;
  const teardown = new Promise(resolve => { finish = resolve; });
  schedule(() => assert.fail("the discarded mount must not connect"))();
  const stop = schedule(() => {
    calls.push("connect");
    return () => { calls.push("dispose"); return teardown; };
  });
  await Promise.resolve();
  stop();
  schedule(() => {
    calls.push("rejoin");
    return async () => {};
  });
  await Promise.resolve();
  assert.deepEqual(calls, ["connect", "dispose"]);
  finish();
  await teardown;
  assert.deepEqual(calls, ["connect", "dispose", "rejoin"]);
});

const abort = "DataChannel error on lossy: User-Initiated Abort, reason=\n{}";
const cause = { errorDetail: "sctp-failure", sctpCauseCode: 12 };
const closed = "publisher data channel 'LOSSY' closed unexpectedly";
const dataTrackClosed = "publisher data channel 'DATA_TRACK_LOSSY' closed unexpectedly";

test("close-only diagnostics wait for the room deletion observed in Brave", context => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const reports = [];
  const diagnostics = createCallRoomDiagnostics(message => reports.push(message));
  diagnostics.error(dataTrackClosed);
  context.mock.timers.tick(3);
  diagnostics.error("publisher data channel 'RELIABLE' closed unexpectedly");
  context.mock.timers.tick(8);
  diagnostics.error(closed);
  assert.deepEqual(reports, []);
  context.mock.timers.tick(11);
  diagnostics.disconnected(true);
  context.mock.timers.tick(1000);
  assert.deepEqual(reports, []);
});

test("an isolated publisher channel close in an active room is reported", context => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const reports = [];
  const diagnostics = createCallRoomDiagnostics(message => reports.push(message));
  diagnostics.error(dataTrackClosed);
  assert.deepEqual(reports, []);
  context.mock.timers.tick(1000);
  assert.deepEqual(reports, [dataTrackClosed]);
});

test("leaving after an active failure preserves the error raised before teardown", () => {
  const reports = [];
  const diagnostics = createCallRoomDiagnostics(message => reports.push(message));
  diagnostics.error(dataTrackClosed);
  diagnostics.closing();
  diagnostics.error(closed);
  diagnostics.disconnected(true);
  assert.deepEqual(reports, [dataTrackClosed]);
});

test("expected remote and local teardown drop the matching SCTP diagnostics only", () => {
  const reports = [];
  const diagnostics = createCallRoomDiagnostics(message => reports.push(message));
  diagnostics.error(abort, cause);
  diagnostics.error(closed);
  diagnostics.disconnected(true);
  diagnostics.closing();
  diagnostics.error(abort, cause);
  diagnostics.error("DataChannel error on lossy: protocol violation", cause);
  assert.deepEqual(reports, ["DataChannel error on lossy: protocol violation"]);
});

test("genuine channel failures and unconfirmed user aborts still report errors", () => {
  const reports = [];
  const diagnostics = createCallRoomDiagnostics(message => reports.push(message));
  diagnostics.error(closed);
  diagnostics.error(abort, { ...cause, sctpCauseCode: 13 });
  diagnostics.error(abort, cause);
  diagnostics.disconnected(false);
  assert.deepEqual(reports, [abort, closed, abort]);
});

test("an SCTP abort still reaches the logger if no disconnect is confirmed", context => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const reports = [];
  const diagnostics = createCallRoomDiagnostics(message => reports.push(message));
  const chromiumMessage = "DataChannel error on lossy: User-Initiated Abort, reason=";
  diagnostics.error(chromiumMessage, cause);
  assert.deepEqual(reports, []);
  context.mock.timers.tick(1000);
  assert.deepEqual(reports, [chromiumMessage]);
});
