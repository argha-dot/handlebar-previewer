import { useState, useEffect, useCallback, useRef } from "react";

export default function App() {
  const [templates, setTemplates] = useState([]);
  const [dir, setDir] = useState("");
  const [selected, setSelected] = useState(null);
  const [preview, setPreview] = useState(null);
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
      setTemplates(json.files);
      setDir(json.dir);
    } catch (err) {
      console.error("Failed to load templates", err);
    }
  }, []);

  // Fetch & render a single template
  const loadPreview = useCallback(async (name) => {
    try {
      const res = await fetch(`/api/templates/${encodeURIComponent(name)}`);
      const json = await res.json();
      setPreview(json);
      setDataJson(JSON.stringify(json.sampleData, null, 2));
    } catch (err) {
      console.error("Failed to load preview", err);
    }
  }, []);

  // Re-render with custom data
  const reRender = useCallback(async () => {
    if (!selected) return;
    try {
      const data = JSON.parse(dataJson);
      const res = await fetch("/api/render", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ template: selected, data }),
      });
      const json = await res.json();
      setPreview((prev) => ({ ...prev, html: json.html }));
    } catch (err) {
      console.error("Render error", err);
    }
  }, [selected, dataJson]);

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

  // Write HTML into iframe
  useEffect(() => {
    if (!preview?.html || !iframeRef.current) return;
    const doc = iframeRef.current.contentDocument;
    doc.open();
    doc.write(preview.html);
    doc.close();
  }, [preview?.html, showSource]);

  const handleSelect = (name) => {
    setSelected(name);
    setShowSource(false);
    loadPreview(name);
  };

  return (
    <div className="app">
      {/* -------- Sidebar -------- */}
      <aside className="sidebar">
        <h2>Email Templates</h2>
        {dir && <div className="dir-info">{dir}</div>}
        <ul className="template-list">
          {templates.map((t) => (
            <li
              key={t}
              className={t === selected ? "active" : ""}
              onClick={() => handleSelect(t)}
            >
              {t}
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
              <button
                className={viewport === "desktop" && !showSource ? "active" : ""}
                onClick={() => { setViewport("desktop"); setShowSource(false); }}
              >
                Desktop
              </button>
              <button
                className={viewport === "mobile" && !showSource ? "active" : ""}
                onClick={() => { setViewport("mobile"); setShowSource(false); }}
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
