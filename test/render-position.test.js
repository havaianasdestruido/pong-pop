// Guards the popup-move bookkeeping in index.js (render/moveWindow).
// The game pushes window.moveTo() only when a popup's rounded position changed,
// and keeps those last-known positions in a fixed, mutated-in-place map so the
// per-frame render path allocates nothing.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SRC = fs.readFileSync(path.join(__dirname, "..", "index.js"), "utf8");

// Runs index.js against stubbed browser APIs and returns the recorded moves.
function runGame({ previews = 1, frames = 120, frameMs = 1000 / 60 } = {}) {
  let rafQueue = [];
  const moves = [];
  const listeners = {};
  let opened = 0;

  function fakeWindow(tag) {
    return {
      closed: false,
      location: { replace() {} },
      resizeTo() {},
      moveTo(x, y) {
        moves.push({ tag, x, y });
      },
      close() {
        this.closed = true;
      },
    };
  }

  const button = {
    textContent: "",
    addEventListener(event, handler) {
      listeners[`button:${event}`] = handler;
    },
  };

  const context = {
    screen: { availWidth: 1920, availHeight: 1080, availLeft: 0, availTop: 0, width: 1920, height: 1080 },
    screenX: 0,
    screenY: 0,
    performance: { now: () => 0 },
    document: { getElementById: () => button, title: "" },
    Math,
    console,
    requestAnimationFrame(fn) {
      rafQueue.push(fn);
      return rafQueue.length;
    },
    cancelAnimationFrame() {},
    open() {
      return fakeWindow(`w${opened++}`);
    },
  };
  context.window = context;
  context.addEventListener = (event, handler) => {
    listeners[event] = handler;
  };

  vm.createContext(context);
  vm.runInContext(SRC, context, { filename: "index.js" });

  for (let i = 0; i < previews; i++) listeners["button:click"]();

  let simulated = 0;
  for (let i = 0; i < frames; i++) {
    const queue = rafQueue;
    rafQueue = [];
    simulated += frameMs;
    for (const fn of queue) fn(simulated);
  }

  return { moves, button, context };
}

test("every popup is moved on the first rendered frame", () => {
  const { moves } = runGame({ frames: 1 });
  // play() moves the sample window once (to probe it), then it becomes the
  // player popup; the first render then positions all three popups.
  const tags = new Set(moves.map((move) => move.tag));
  assert.strictEqual(tags.size, 3);
  assert.ok(moves.length >= 3);
  for (const move of moves) {
    assert.ok(Number.isInteger(move.x) && Number.isInteger(move.y), `unrounded move ${move.x},${move.y}`);
  }
});

test("steady-state frames never re-move a popup to the same rounded position", () => {
  const { moves } = runGame({ frames: 120 });
  // Skip the setup moves: play()'s probe plus the first render, which
  // legitimately repeat a position.
  const lastByTag = new Map();
  for (const move of moves.slice(4)) {
    const key = `${move.x},${move.y}`;
    assert.notStrictEqual(
      key,
      lastByTag.get(move.tag),
      `popup ${move.tag} was re-moved to the identical position ${key}`,
    );
    lastByTag.set(move.tag, key);
  }
});

test("a stationary paddle costs the same number of moves regardless of frame count", () => {
  // The ball travels and the AI tracks it, so they move constantly; the idle
  // player paddle must be moved once at setup and then never again.
  const playerMoves = (frames) => runGame({ frames }).moves.filter((move) => move.x === 80).length;
  assert.strictEqual(
    playerMoves(200),
    playerMoves(1),
    "player paddle moves must not scale with the number of frames",
  );
});

test("replaying resets cached positions so popups are moved again", () => {
  const single = runGame({ previews: 1, frames: 90 });
  const double = runGame({ previews: 2, frames: 90 });
  assert.ok(
    double.moves.length > single.moves.length,
    "starting a second game must re-issue moves for the new popups",
  );
});
