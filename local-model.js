import { Worker } from "node:worker_threads";
import { existsSync } from "node:fs";
const path = process.env.MODEL_PATH || "models/smol.gguf";
export const enabled = process.env.LOCAL_AI !== "off" && existsSync(path);
let worker,
  serial = 0,
  ready = false,
  completed = 0;
const pending = new Map();
export function modelStatus() {
  return {
    mode: process.env.AI_KEY ? "remote" : enabled ? "local" : "rules",
    ready,
    completed,
  };
}
export function warm() {
  if (!enabled || process.env.AI_KEY || worker) return;
  worker = new Worker(new URL("./inference.js", import.meta.url), {
    workerData: path,
  });
  worker.on("message", ({ id, choice, ready: loaded }) => {
    if (loaded) {
      ready = true;
      console.info("Local model ready");
      return;
    }
    if (choice) completed++;
    pending.get(id)?.(choice);
  });
  worker.on("error", (e) => console.error("Model unavailable:", e.message));
  worker.on("exit", () => {
    ready = false;
    worker = null;
    for (const done of pending.values()) done();
  });
  worker.unref();
}
export async function localChoice(task, data, labels, timeout) {
  warm();
  if (!worker || pending.size >= 8) return;
  return new Promise((resolve) => {
    const id = ++serial;
    const timer = setTimeout(() => done(), timeout);
    function done(value) {
      clearTimeout(timer);
      pending.delete(id);
      resolve(value);
    }
    pending.set(id, done);
    worker.postMessage({
      id,
      task,
      data,
      labels,
      deadline: Date.now() + timeout,
    });
  });
}
