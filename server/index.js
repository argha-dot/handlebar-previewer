import express from "express";
import cors from "cors";
import Handlebars from "handlebars";
import fs from "fs";
import path from "path";
import { glob } from "glob";
import chokidar from "chokidar";

const app = express();
app.use(cors());
app.use(express.json());

const TEMPLATES_DIR = process.argv[2] || process.env.TEMPLATES_DIR;

if (!TEMPLATES_DIR) {
  console.error(
    "Usage: node server/index.js <path-to-templates-folder>\n" +
      "  or set TEMPLATES_DIR env variable",
  );
  process.exit(1);
}

const resolvedDir = path.resolve(TEMPLATES_DIR);

if (!fs.existsSync(resolvedDir)) {
  console.error(`Templates directory not found: ${resolvedDir}`);
  process.exit(1);
}

// Auto-detect the partials directory name
const PARTIALS_DIRS = ["shared", "partials", "_partials"];
const detectedPartialsDirs = PARTIALS_DIRS.filter((name) =>
  fs.existsSync(path.join(resolvedDir, name)),
);

console.log(`Watching templates in: ${resolvedDir}`);
console.log(
  `Partials directories: ${detectedPartialsDirs.length ? detectedPartialsDirs.join(", ") : "(none found)"}`,
);

// --- Partials ----------------------------------------------------------

/**
 * Register every .hbs/.handlebars file inside the partials directories.
 * Registered by FILENAME only (no folder prefix) so templates can use:
 *   {{> header}}  or  {{#> container}} … {{/container}}
 */
function registerPartials() {
  const existing = Handlebars.partials;
  for (const key of Object.keys(existing)) {
    Handlebars.unregisterPartial(key);
  }

  const registered = [];

  for (const dirName of detectedPartialsDirs) {
    const partialsPath = path.join(resolvedDir, dirName);
    const patterns = ["**/*.hbs", "**/*.handlebars"];
    const files = [];
    for (const p of patterns) {
      files.push(...glob.sync(p, { cwd: partialsPath, nodir: true }));
    }

    for (const f of [...new Set(files)]) {
      const name = path.basename(f).replace(/\.(hbs|handlebars)$/, "");
      const source = fs.readFileSync(path.join(partialsPath, f), "utf-8");
      Handlebars.registerPartial(name, source);
      registered.push(name);
    }
  }

  console.log(
    `Registered ${registered.length} partial(s): ${registered.join(", ")}`,
  );
  return registered;
}

registerPartials();

// --- Custom helpers (stubs for preview) --------------------------------

Handlebars.registerHelper("cents-to-dollars", (cents) => {
  const val = Number(cents);
  if (isNaN(val)) return cents;
  return (val / 100).toFixed(2);
});

Handlebars.registerHelper("format-date", (date, format) => {
  if (!date) return "";
  try {
    const d = new Date(date);
    if (isNaN(d.getTime())) return String(date);
    return d.toLocaleDateString("en-US", {
      year: "numeric",
      month: "long",
      day: "numeric",
    });
  } catch {
    return String(date);
  }
});

Handlebars.registerHelper("stringify-month", (month) => {
  const months = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
  ];
  const idx = Number(month);
  if (isNaN(idx) || idx < 0 || idx > 11) return String(month);
  return months[idx];
});

Handlebars.registerHelper("greater-than", (a, b) => {
  return Number(a) > Number(b);
});

// --- Template discovery ------------------------------------------------

/**
 * Discover email template folders.
 * A valid template folder contains html.handlebars and/or plain.handlebars.
 * Skips partials directories and loose files.
 */
function discoverTemplates() {
  const skip = new Set([...detectedPartialsDirs]);
  const entries = fs.readdirSync(resolvedDir, { withFileTypes: true });
  const templates = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (skip.has(entry.name)) continue;

    const folderPath = path.join(resolvedDir, entry.name);
    const hasHtml = fs.existsSync(path.join(folderPath, "html.handlebars"));
    const hasPlain = fs.existsSync(path.join(folderPath, "plain.handlebars"));

    if (hasHtml || hasPlain) {
      templates.push({ name: entry.name, hasHtml, hasPlain });
    }
  }

  return templates.sort((a, b) => a.name.localeCompare(b.name));
}

function readTemplate(folder, variant) {
  const filename = variant === "plain" ? "plain.handlebars" : "html.handlebars";
  const full = path.join(resolvedDir, folder, filename);
  return fs.readFileSync(full, "utf-8");
}

function renderTemplate(source, data) {
  const template = Handlebars.compile(source, { strict: false });
  return template(data);
}

/**
 * Load sample data — looks for data.json in the template folder.
 */
function loadTemplateData(folder) {
  const candidates = [
    path.join(resolvedDir, folder, "data.json"),
    path.join(resolvedDir, folder, "sample.json"),
  ];
  for (const f of candidates) {
    if (fs.existsSync(f)) {
      try {
        return JSON.parse(fs.readFileSync(f, "utf-8"));
      } catch {
        return {};
      }
    }
  }
  return {};
}

// --- SSE for live-reload -----------------------------------------------

let clients = [];

app.get("/api/events", (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();

  clients.push(res);
  req.on("close", () => {
    clients = clients.filter((c) => c !== res);
  });
});

function broadcast(event, data) {
  for (const c of clients) {
    c.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }
}

chokidar.watch(resolvedDir, { ignoreInitial: true }).on("all", (ev, fp) => {
  console.log(`[${ev}] ${fp}`);
  // Re-register partials when any file in a partials dir changes
  const rel = path.relative(resolvedDir, fp);
  if (
    detectedPartialsDirs.some(
      (d) => rel.startsWith(d + path.sep) || rel.startsWith(d + "/"),
    )
  ) {
    registerPartials();
  }
  broadcast("change", { event: ev, file: rel });
});

// --- API routes --------------------------------------------------------

// List all template folders
app.get("/api/templates", (_req, res) => {
  const templates = discoverTemplates();
  res.json({ dir: resolvedDir, templates });
});

// List registered partials
app.get("/api/partials", (_req, res) => {
  const names = Object.keys(Handlebars.partials).sort();
  res.json({ partials: names });
});

// Get a specific template — ?variant=html|plain (defaults to html)
app.get("/api/templates/:folder", (req, res) => {
  const { folder } = req.params;
  const variant = req.query.variant === "plain" ? "plain" : "html";

  try {
    const source = readTemplate(folder, variant);
    const sampleData = loadTemplateData(folder);
    const rendered = renderTemplate(source, sampleData);
    res.json({ folder, variant, source, html: rendered, sampleData });
  } catch (err) {
    res.status(404).json({ error: err.message });
  }
});

// Render with custom data
app.post("/api/render", (req, res) => {
  const { folder, variant, data } = req.body;
  try {
    const source = readTemplate(folder, variant || "html");
    const rendered = renderTemplate(source, data || {});
    res.json({ html: rendered });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, () =>
  console.log(`Email preview server running on http://localhost:${PORT}`),
);
