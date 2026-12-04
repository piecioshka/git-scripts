const path = require("node:path");
const process = require("node:process");

const { gray, green } = require("./__colors");
const { mapInOrder } = require("./__workspace");

const FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const FRAME_INTERVAL = 100;

// Moving the cursor needs a real terminal, and DEBUG prints the Git commands
// in the middle of the work, which would end up inside the live lines.
function isProgressEnabled(stream, env) {
  const isDebug = env.DEBUG === "true" || env.DEBUG === "1";
  return Boolean(stream.isTTY) && env.TERM !== "dumb" && !isDebug;
}

// A line that wraps would take two rows and break the cursor movement, so the
// name is cut to the width of the terminal.
function formatRunning(name, seconds, frame, columns) {
  const time = `${seconds}s`;
  const room = Math.max(columns - time.length - 4, 1);
  const label = name.length > room ? `${name.slice(0, room - 1)}…` : name;
  return `${gray(frame)} ${label} ${gray(time)}`;
}

// The live lines below the results: one for every item that is being handled,
// and the number of finished ones whose results wait for an earlier item.
function createProgress(stream) {
  const running = new Map();
  let waiting = 0;
  let drawnLines = 0;
  let timer = null;
  let scheduled = null;

  function clear() {
    if (drawnLines > 0) stream.write(`\x1b[${drawnLines}A\x1b[J`);
    drawnLines = 0;
  }

  function draw() {
    const now = Date.now();
    const frame = FRAMES[Math.floor(now / FRAME_INTERVAL) % FRAMES.length];
    const maxLines = Math.max((stream.rows || 24) - 2, 1);
    const lines = [...running].slice(0, maxLines).map(([item, start]) => {
      const seconds = Math.floor((now - start) / 1000);
      const name = path.basename(item);
      return formatRunning(name, seconds, frame, stream.columns || 80);
    });
    if (waiting > 0 && running.size > 0) {
      const count = `${waiting} done, waiting for the ones above`;
      lines.push(`${green("✓")} ${gray(count)}`);
    }
    // Everything goes out in one write, over the previous lines: clearing them
    // first would make the terminal flicker.
    const up = drawnLines > 0 ? `\x1b[${drawnLines}A` : "";
    const output = lines.map((line) => `${line}\x1b[K\n`).join("");
    if (up || output) stream.write(`${up}${output}\x1b[J`);
    drawnLines = lines.length;
  }

  // A finished item, its result and the next item come right after each other,
  // so they are drawn together.
  function scheduleDraw() {
    scheduled ??= setImmediate(() => {
      scheduled = null;
      draw();
    });
  }

  return {
    start(item) {
      running.set(item, Date.now());
      timer ??= setInterval(draw, FRAME_INTERVAL);
      scheduleDraw();
    },
    finish(item) {
      running.delete(item);
      waiting += 1;
    },
    // Prints above the live lines.
    print(callback) {
      waiting -= 1;
      clear();
      callback();
      scheduleDraw();
    },
    stop() {
      clearInterval(timer);
      clearImmediate(scheduled);
      clear();
    },
  };
}

// `mapInOrder` that names the items being handled at the bottom of the
// terminal. Anywhere else (a pipe, a file) it is a plain `mapInOrder`.
async function mapWithProgress(
  items,
  jobs,
  task,
  onResult,
  { stream = process.stdout, env = process.env } = {},
) {
  if (!isProgressEnabled(stream, env)) {
    return mapInOrder(items, jobs, task, onResult);
  }
  const progress = createProgress(stream);
  try {
    await mapInOrder(
      items,
      jobs,
      async (item) => {
        progress.start(item);
        try {
          return await task(item);
        } finally {
          progress.finish(item);
        }
      },
      (item, result) => progress.print(() => onResult(item, result)),
    );
  } finally {
    progress.stop();
  }
}

module.exports = {
  isProgressEnabled,
  formatRunning,
  mapWithProgress,
};
