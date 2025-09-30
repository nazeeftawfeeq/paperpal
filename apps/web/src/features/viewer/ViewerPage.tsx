import { useEffect, useState } from "react";
import { useParams, Link } from "react-router-dom";
import type { Document as DocType } from "../../lib/api";
import { getDocument } from "../../lib/api";

import { Worker, Viewer } from "@react-pdf-viewer/core";
import { defaultLayoutPlugin } from "@react-pdf-viewer/default-layout";
import "@react-pdf-viewer/core/lib/styles/index.css";
import "@react-pdf-viewer/default-layout/lib/styles/index.css";

export default function ViewerPage() {
  const { id } = useParams();
  const [doc, setDoc] = useState<DocType | null>(null);
  const layoutPluginInstance = defaultLayoutPlugin();

  useEffect(() => {
    (async () => setDoc(await getDocument(Number(id))))();
  }, [id]);

  if (!doc) return <div className="p-3">Loading…</div>;

  return (
    <div className="d-flex flex-column h-100">
      <div className="border-bottom d-flex align-items-center justify-content-between p-2">
        <div>
          <Link to="/library" className="btn btn-sm btn-outline-secondary me-2">
            ← Back
          </Link>
          <strong>{doc.title}</strong>
        </div>
        <div className="small text-muted">{doc.mime}</div>
      </div>
      <div className="flex-fill" style={{ minHeight: 0 }}>
        <Worker workerUrl="https://unpkg.com/pdfjs-dist@3.11.174/build/pdf.worker.min.js">
          <Viewer fileUrl={doc.file} plugins={[layoutPluginInstance]} />
        </Worker>
      </div>
    </div>
  );
}
