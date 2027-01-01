// Renders the animated HTML in this folder to GIFs in the folder above.
// Usage: node render.mjs <path to chrome or chromium>   (needs Node 22+ and ffmpeg)
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const here = import.meta.dirname;
const LOOP = 6000; // ms
const jobs = [
  { name: "banner", width: 1200, height: 400, frames: 100, port: 9471 },
  { name: "typevibe-dark", width: 560, height: 422, frames: 60, port: 9472 },
  { name: "typevibe-light", width: 560, height: 422, frames: 60, port: 9473 },
  { name: "divider", width: 1000, height: 4, frames: 30, port: 9474 },
];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function render({ name, width, height, frames, port }) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`));
  const chrome = spawn(process.argv[2], ["--headless", `--remote-debugging-port=${port}`, `--user-data-dir=${tmp}/profile`, "about:blank"]);
  try {
    let page;
    for (let i = 0; i < 50 && !page; i++) {
      await sleep(200);
      const tabs = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).catch(() => []);
      page = tabs.find((t) => t.type === "page");
    }
    if (!page) throw new Error("Chrome did not start");
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve) => (ws.onopen = resolve));
    const waiting = new Map();
    let id = 0;
    ws.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      waiting.get(message.id)?.(message.result);
    };
    const send = (method, params = {}) =>
      new Promise((resolve) => {
        waiting.set(++id, resolve);
        ws.send(JSON.stringify({ id, method, params }));
      });
    const run = (expression) => send("Runtime.evaluate", { expression, awaitPromise: true });

    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    await send("Page.navigate", { url: `file:///${path.join(here, `${name}.html`).replaceAll("\\", "/")}#still` });
    await sleep(1000);
    await run("document.fonts.ready");
    for (let f = 0; f < frames; f++) {
      await run(`seek(${(f * LOOP) / frames})`);
      const { data } = await send("Page.captureScreenshot");
      fs.writeFileSync(path.join(tmp, `${String(f).padStart(3, "0")}.png`), Buffer.from(data, "base64"));
    }
    execFileSync("ffmpeg", ["-v", "error", "-y", "-framerate", String((frames * 1000) / LOOP), "-i", path.join(tmp, "%03d.png"), "-filter_complex",
      "split[a][b];[a]palettegen=stats_mode=full[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle", path.join(here, "..", `${name}.gif`)]);
  } finally {
    chrome.kill();
  }
}
await Promise.all(jobs.map(render));
