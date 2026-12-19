const express = require("express");
const sharp = require("sharp");
const os = require("node:os");
const crypto = require("node:crypto");

const app = express();
app.use(express.json({ limit: "2mb" }));

const PORT = Number(process.env.PORT || 3000);
const MAX_PARALLEL = Number(process.env.MAX_PARALLEL || 8);
const DEFAULT_PARALLEL = Number(process.env.DEFAULT_PARALLEL || 4);
const DEFAULT_MEGAPIXELS = Number(process.env.DEFAULT_MEGAPIXELS || 24);
const jobs = new Map();

sharp.concurrency(1);

function memoryStats() {
  const m = process.memoryUsage();
  return {
    rssMiB: +(m.rss / 1024 / 1024).toFixed(1),
    heapUsedMiB: +(m.heapUsed / 1024 / 1024).toFixed(1),
    externalMiB: +(m.external / 1024 / 1024).toFixed(1),
    arrayBuffersMiB: +(m.arrayBuffers / 1024 / 1024).toFixed(1)
  };
}

async function processImage(width, height, seed) {
  // A raw RGB image is a real pixel buffer. At 24MP it occupies about 72MB.
  const raw = Buffer.alloc(width * height * 3);
  // Touch the buffer so its pages are backed by physical memory.
  raw.fill(seed);

  const output = await sharp(raw, {
    raw: { width, height, channels: 3 }
  })
    .rotate(90)
    .resize({ width: 3000, height: 3000, fit: "inside" })
    .blur(1.2)
    .jpeg({ quality: 82, progressive: true })
    .toBuffer();

  return output.length;
}

async function runWorker(job, workerNumber) {
  const width = Math.max(1000, Math.floor(Math.sqrt(job.megapixels * 1_000_000)));
  const height = Math.ceil((job.megapixels * 1_000_000) / width);
  let iterations = 0;

  while (!job.stopAt || Date.now() < job.stopAt) {
    if (job.cancelled) break;
    const seed = crypto.randomBytes(1)[0];
    const outputBytes = await processImage(width, height, seed);
    iterations += 1;
    job.completedImages += 1;
    job.outputBytes += outputBytes;
  }

  return { workerNumber, iterations };
}

function startJob({ durationSeconds, parallel, megapixels }) {
  const id = crypto.randomUUID();
  const job = {
    id,
    startedAt: new Date().toISOString(),
    durationSeconds,
    parallel,
    megapixels,
    stopAt: Date.now() + durationSeconds * 1000,
    cancelled: false,
    completedImages: 0,
    outputBytes: 0,
    status: "running"
  };

  jobs.set(id, job);

  Promise.all(
    Array.from({ length: parallel }, (_, i) => runWorker(job, i + 1))
  ).then((workers) => {
    job.status = "completed";
    job.finishedAt = new Date().toISOString();
    job.workers = workers;
  }).catch((error) => {
    job.status = "failed";
    job.error = error.message;
    job.finishedAt = new Date().toISOString();
  });

  return job;
}

app.get("/", (_req, res) => {
  res.type("html").send(`
    <h1>Image Processing Service</h1>
    <p>Real image transformations using libvips through Sharp.</p>
    <ul>
      <li><a href="/health">Health</a></li>
      <li><a href="/status">Runtime status</a></li>
    </ul>
    <p>Start processing: POST /jobs?durationSeconds=60&parallel=4&megapixels=24</p>
  `);
});

app.get("/health", (_req, res) => {
  res.json({ status: "ok" });
});

app.get("/status", (_req, res) => {
  res.json({
    service: "image-processing-service",
    hostname: os.hostname(),
    uptimeSeconds: Math.floor(process.uptime()),
    memory: memoryStats(),
    activeJobs: [...jobs.values()].filter(j => j.status === "running").length,
    jobs: [...jobs.values()].map(j => ({
      id: j.id,
      status: j.status,
      parallel: j.parallel,
      megapixels: j.megapixels,
      completedImages: j.completedImages
    }))
  });
});

app.post("/jobs", (req, res) => {
  const durationSeconds = Math.min(600, Math.max(5, Number(req.query.durationSeconds ?? req.body.durationSeconds ?? 60)));
  const parallel = Math.min(MAX_PARALLEL, Math.max(1, Number(req.query.parallel ?? req.body.parallel ?? DEFAULT_PARALLEL)));
  const megapixels = Math.min(40, Math.max(1, Number(req.query.megapixels ?? req.body.megapixels ?? DEFAULT_MEGAPIXELS)));

  const active = [...jobs.values()].filter(j => j.status === "running").length;
  if (active >= 2) {
    return res.status(429).json({ error: "Two processing jobs are already active. Try again later." });
  }

  const job = startJob({ durationSeconds, parallel, megapixels });
  res.status(202).json({
    message: "Image processing job accepted",
    jobId: job.id,
    durationSeconds,
    parallelWorkers: parallel,
    megapixelsPerImage: megapixels,
    statusUrl: `/jobs/${job.id}`
  });
});

app.get("/jobs/:id", (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: "Job not found" });
  res.json({
    ...job,
    memory: memoryStats()
  });
});

app.post("/jobs/:id/cancel", (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: "Job not found" });
  job.cancelled = true;
  job.status = "cancelling";
  res.json({ message: "Cancellation requested", jobId: job.id });
});

const server = app.listen(PORT, "0.0.0.0", () => {
  console.log(`Image processing service listening on ${PORT}`);
  console.log("Ready to process image transformation jobs.");
});

function shutdown() {
  for (const job of jobs.values()) job.cancelled = true;
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
