const path = require("node:path");
const process = require("node:process");

const { gray } = require("./__colors");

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

// The live lines below the results: one for every item that is being handled.
function createProgress(stream) {
  const running = new Map();
  let drawnLines = 0;
  let timer = null;

  function clear() {
    if (drawnLines > 0) stream.write(`\x1b[${drawnLines}A\x1b[J`);
    drawnLines = 0;
  }

  function draw() {
    const now = Date.now();
    const frame = FRAMES[Math.floor(now / FRAME_INTERVAL) % FRAMES.length];
    const maxLines = Math.max((stream.rows || 24) - 1, 1);
    const lines = [...running].slice(0, maxLines).map(([item, start]) => {
      const seconds = Math.floor((now - start) / 1000);
      const name = path.basename(item);
      return formatRunning(name, seconds, frame, stream.columns || 80);
    });
    // Everything goes out in one write, over the previous lines: clearing them
    // first would make the terminal flicker.
    const up = drawnLines > 0 ? `\x1b[${drawnLines}A` : "";
    const output = lines.map((line) => `${line}\x1b[K\n`).join("");
    if (up || output) stream.write(`${up}${output}\x1b[J`);
    drawnLines = lines.length;
  }

  return {
    start(item) {
      running.set(item, Date.now());
      timer ??= setInterval(draw, FRAME_INTERVAL);
      draw();
    },
    finish(item) {
      running.delete(item);
    },
    // Prints above the live lines.
    print(callback) {
      clear();
      callback();
      draw();
    },
    stop() {
      clearInterval(timer);
      clear();
    },
  };
}

// Runs `map` (`mapInOrder` or `mapAsCompleted`) and names the items that are
// being handled at the bottom of the terminal. Anywhere else (a pipe, a file)
// it is a plain `map`.
async function mapWithProgress(
  map,
  items,
  jobs,
  task,
  onResult,
  { stream = process.stdout, env = process.env } = {},
) {
  if (!isProgressEnabled(stream, env)) {
    return map(items, jobs, task, onResult);
  }
  const progress = createProgress(stream);
  try {
    await map(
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
