const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");

const { setColorsEnabled } = require("./__colors");
const { mapAsCompleted, mapInOrder } = require("./__workspace");
const {
  isProgressEnabled,
  formatRunning,
  mapWithProgress,
} = require("./__progress");

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function createStream(options = {}) {
  const stream = { isTTY: true, columns: 80, rows: 24, output: "", ...options };
  stream.write = (text) => (stream.output += text);
  return stream;
}

// What a terminal shows after the output: handles only the sequences in use.
function renderScreen(output) {
  const lines = [""];
  let row = 0;
  for (const [token, up] of output.matchAll(
    /\x1b\[(\d*)[AJK]|\n|[^\x1b\n]+/g,
  )) {
    if (token === "\n") {
      row += 1;
      lines[row] ??= "";
    } else if (token.endsWith("A") && token.startsWith("\x1b")) {
      row -= Number(up);
    } else if (token === "\x1b[J") {
      lines.length = row + 1;
      lines[row] = "";
    } else if (token !== "\x1b[K") {
      lines[row] = token;
    }
  }
  return lines.filter(Boolean);
}

before(() => setColorsEnabled(false));
after(() => setColorsEnabled(true));

describe("isProgressEnabled", () => {
  it("needs a terminal that can move the cursor", () => {
    assert.equal(isProgressEnabled({ isTTY: true }, {}), true);
    assert.equal(isProgressEnabled({}, {}), false);
    assert.equal(isProgressEnabled({ isTTY: true }, { TERM: "dumb" }), false);
  });

  it("is off when the Git commands are printed", () => {
    assert.equal(isProgressEnabled({ isTTY: true }, { DEBUG: "true" }), false);
  });
});

describe("formatRunning", () => {
  it("shows the name and the time", () => {
    assert.equal(formatRunning("herald", 12, "*", 80), "* herald 12s");
  });

  it("fits a long name in the width of the terminal", () => {
    const line = formatRunning("a".repeat(50), 3, "*", 20);
    assert.ok(line.length < 20);
    assert.match(line, /…/);
  });
});

describe("mapWithProgress", () => {
  for (const map of [mapAsCompleted, mapInOrder]) {
    it(`names the running items and leaves only results (${map.name})`, async () => {
      const stream = createStream();
      let during;
      await mapWithProgress(
        map,
        ["/w/slow", "/w/fast"],
        2,
        async (item) => {
          await delay(item === "/w/slow" ? 40 : 5);
          return item;
        },
        (item) => {
          during ??= stream.output;
          stream.write(`done ${item}\n`);
        },
        { stream, env: {} },
      );
      assert.match(during, /slow 0s/);
      assert.match(during, /fast 0s/);
      const expected = ["done /w/fast", "done /w/slow"];
      assert.deepEqual(
        renderScreen(stream.output),
        map === mapInOrder ? expected.reverse() : expected,
      );
    });
  }

  it("draws no more lines than the terminal has", async () => {
    const stream = createStream({ rows: 3 });
    let during;
    await mapWithProgress(
      mapAsCompleted,
      ["a", "b", "c", "d"],
      4,
      async () => {
        await delay(5);
        during ??= renderScreen(stream.output);
      },
      () => {},
      { stream, env: {} },
    );
    assert.equal(during.length, 2);
  });

  it("passes errors on and writes nothing to a pipe", async () => {
    const stream = createStream({ isTTY: false });
    const errors = [];
    await mapWithProgress(
      mapAsCompleted,
      ["a"],
      1,
      () => {
        throw new Error("boom");
      },
      (item, { error }) => errors.push(error.message),
      { stream, env: {} },
    );
    assert.deepEqual(errors, ["boom"]);
    assert.equal(stream.output, "");
  });
});
