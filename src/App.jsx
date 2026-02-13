import { useState, useEffect, useCallback, useRef } from "react";

export default function App() {
  const [templates, setTemplates] = useState([]);
  const [dir, setDir] = useState("");
  const [selected, setSelected] = useState(null);
  const [preview, setPreview] = useState(null);
  const [variant, setVariant] = useState("html"); // "html" | "plain"
  const [viewport, setViewport] = useState("desktop");
  const [showSource, setShowSource] = useState(false);
  const [showData, setShowData] = useState(false);
  const [dataJson, setDataJson] = useState("{}");
  const iframeRef = useRef(null);

  // Fetch template list
  const loadTemplates = useCallback(async () => {
    try {
      const res = await fetch("/api/templates");
      const json = await res.json();
      setTemplates(json.templates);
      setDir(json.dir);
    } catch (err) {
      console.error("Failed to load templates", err);
    }
  }, []);

  // Fetch & render a single template
  const loadPreview = useCallback(
    async (name, v) => {
      const useVariant = v || variant;
      try {
        const res = await fetch(
          `/api/templates/${encodeURIComponent(name)}?variant=${useVariant}`,
        );
        const json = await res.json();
        setPreview(json);
        setDataJson(JSON.stringify(json.sampleData, null, 2));
      } catch (err) {
        console.error("Failed to load preview", err);
      }
    },
    [variant],
  );

  // Re-render with custom data
  const reRender = useCallback(async () => {
    if (!selected) return;
    try {
      const data = JSON.parse(dataJson);
      const res = await fetch("/api/render", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folder: selected, variant, data }),
      });
      const json = await res.json();
      setPreview((prev) => ({ ...prev, html: json.html }));
    } catch (err) {
      console.error("Render error", err);
    }
  }, [selected, variant, dataJson]);

  // Initial load
  useEffect(() => {
    loadTemplates();
  }, [loadTemplates]);

  // SSE live-reload
  useEffect(() => {
    const es = new EventSource("/api/events");
    es.addEventListener("change", () => {
      loadTemplates();
      if (selected) loadPreview(selected);
    });
    return () => es.close();
  }, [loadTemplates, loadPreview, selected]);

  // Write HTML into iframe (only for html variant)
  useEffect(() => {
    if (!preview?.html || !iframeRef.current || showSource) return;
    if (variant === "plain") return; // plain text doesn't use iframe
    const doc = iframeRef.current.contentDocument;
    doc.open();
    doc.write(preview.html);
    doc.close();
  }, [preview?.html, showSource, variant]);

  const handleSelect = (name) => {
    setSelected(name);
    setShowSource(false);
    loadPreview(name);
  };

  const handleVariantChange = (v) => {
    setVariant(v);
    setShowSource(false);
    if (selected) loadPreview(selected, v);
  };

  // Find the selected template's metadata
  const selectedMeta = templates.find((t) => t.name === selected);

  return (
    <div className="app">
      {/* -------- Sidebar -------- */}
      <aside className="sidebar">
        <h2>Email Templates</h2>
        {dir && <div className="dir-info">{dir}</div>}
        <ul className="template-list">
          {templates.map((t) => (
            <li
              key={t.name}
              className={t.name === selected ? "active" : ""}
              onClick={() => handleSelect(t.name)}
            >
              {t.name}
            </li>
          ))}
          {templates.length === 0 && (
            <li style={{ color: "#666", cursor: "default" }}>
              No templates found
            </li>
          )}
        </ul>
      </aside>

      {/* -------- Main content -------- */}
      <div className="main">
        {selected && preview ? (
          <>
            <div className="toolbar">
              <h3>{selected}</h3>

              {/* Variant toggle */}
              <div className="variant-toggle">
                <button
                  className={variant === "html" ? "active" : ""}
                  disabled={selectedMeta && !selectedMeta.hasHtml}
                  onClick={() => handleVariantChange("html")}
                >
                  HTML
                </button>
                <button
                  className={variant === "plain" ? "active" : ""}
                  disabled={selectedMeta && !selectedMeta.hasPlain}
                  onClick={() => handleVariantChange("plain")}
                >
                  Plain
                </button>
              </div>

              <span className="toolbar-sep" />

              <button
                className={
                  viewport === "desktop" && !showSource ? "active" : ""
                }
                onClick={() => {
                  setViewport("desktop");
                  setShowSource(false);
                }}
              >
                Desktop
              </button>
              <button
                className={
                  viewport === "mobile" && !showSource ? "active" : ""
                }
                onClick={() => {
                  setViewport("mobile");
                  setShowSource(false);
                }}
              >
                Mobile
              </button>
              <button
                className={showSource ? "active" : ""}
                onClick={() => setShowSource(!showSource)}
              >
                Source
              </button>
              <button
                className={showData ? "active" : ""}
                onClick={() => setShowData(!showData)}
              >
                Data
              </button>
            </div>

            <div className="preview-area">
              {showSource ? (
                <div className="source-view">
                  <pre>{preview.source}</pre>
                </div>
              ) : variant === "plain" ? (
                <div className="source-view">
                  <pre className="plain-preview">{preview.html}</pre>
                </div>
              ) : (
                <div className={`preview-frame-wrap ${viewport}`}>
                  <iframe ref={iframeRef} title="Email Preview" />
                </div>
              )}

              {showData && (
                <div className="data-panel">
                  <h4>Template Data (JSON)</h4>
                  <textarea
                    value={dataJson}
                    onChange={(e) => setDataJson(e.target.value)}
                    spellCheck={false}
                  />
                  <div className="actions">
                    <button onClick={reRender}>Re-render</button>
                  </div>
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="empty-state">
            ← Select a template to preview
          </div>
        )}
      </div>
    </div>
  );
}
