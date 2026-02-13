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

console.log(`Watching templates in: ${resolvedDir}`);

// --- helpers -----------------------------------------------------------

/**
 * Register every .hbs / .handlebars file as a Handlebars partial.
 * The partial name is the relative path minus extension, using forward slashes.
 * e.g.  partials/header.hbs  →  {{> partials/header }}
 *       _footer.hbs          →  {{> _footer }}
 *       welcome.hbs          →  {{> welcome }}
 */
function registerPartials() {
  // Clear previously registered partials so renames/deletes are reflected
  const existing = Handlebars.partials;
  for (const key of Object.keys(existing)) {
    Handlebars.unregisterPartial(key);
  }

  const patterns = ["**/*.hbs", "**/*.handlebars"];
  const files = [];
  for (const p of patterns) {
    files.push(...glob.sync(p, { cwd: resolvedDir, nodir: true }));
  }

  const registered = [];
  for (const f of [...new Set(files)]) {
    const name = f.replace(/\\+/g, "/").replace(/\.(hbs|handlebars)$/, "");
    const source = fs.readFileSync(path.join(resolvedDir, f), "utf-8");
    Handlebars.registerPartial(name, source);
    registered.push(name);
  }

  console.log(`Registered ${registered.length} partial(s): ${registered.join(", ")}`);
  return registered;
}

// Register partials on startup
registerPartials();

function discoverTemplates() {
  const patterns = ["**/*.hbs", "**/*.handlebars", "**/*.html"];
  const files = [];
  for (const p of patterns) {
    files.push(...glob.sync(p, { cwd: resolvedDir, nodir: true }));
  }
  // dedupe
  return [...new Set(files)].sort();
}

function readTemplate(relativePath) {
  const full = path.join(resolvedDir, relativePath);
  return fs.readFileSync(full, "utf-8");
}

function renderTemplate(source, data) {
  const template = Handlebars.compile(source, { strict: false });
  return template(data);
}

/**
 * Try to find a companion JSON data file for a template.
 * e.g. welcome.hbs  →  welcome.json  or  welcome.data.json
 */
function findSampleData(relativePath) {
  const dir = path.join(resolvedDir, path.dirname(relativePath));
  const base = path.basename(relativePath, path.extname(relativePath));

  const candidates = [
    path.join(dir, `${base}.json`),
    path.join(dir, `${base}.data.json`),
  ];

  for (const c of candidates) {
    if (fs.existsSync(c)) {
      try {
        return JSON.parse(fs.readFileSync(c, "utf-8"));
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

// Watch for file changes — re-register partials on every change
chokidar.watch(resolvedDir, { ignoreInitial: true }).on("all", (ev, fp) => {
  console.log(`[${ev}] ${fp}`);
  registerPartials();
  broadcast("change", { event: ev, file: path.relative(resolvedDir, fp) });
});

// --- API routes --------------------------------------------------------

// List all registered partials
app.get("/api/partials", (_req, res) => {
  const names = Object.keys(Handlebars.partials).sort();
  res.json({ partials: names });
});

// List all templates
app.get("/api/templates", (_req, res) => {
  const files = discoverTemplates();
  res.json({ dir: resolvedDir, files });
});

// Get raw source + rendered HTML for a template
app.get("/api/templates/:name(*)", (req, res) => {
  const name = req.params.name;
  try {
    const source = readTemplate(name);
    const sampleData = findSampleData(name);
    const html = renderTemplate(source, sampleData);
    res.json({ name, source, html, sampleData });
  } catch (err) {
    res.status(404).json({ error: err.message });
  }
});

// Render with custom data
app.post("/api/render", (req, res) => {
  const { template, data } = req.body;
  try {
    const source = readTemplate(template);
    const html = renderTemplate(source, data || {});
    res.json({ html });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, () =>
  console.log(`Email preview server running on http://localhost:${PORT}`),
);
