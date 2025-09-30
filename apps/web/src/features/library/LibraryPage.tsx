import { useEffect, useMemo, useState } from "react";
import type { Document } from "../../lib/api";
import { listDocuments, uploadDocument, deleteDocument } from "../../lib/api";
import { Link } from "react-router-dom";

export default function LibraryPage() {
  const [docs, setDocs] = useState<Document[]>([]);
  const [sel, setSel] = useState<Document | null>(null);
  const [q, setQ] = useState("");
  const [uploading, setUploading] = useState(false);

  async function load() {
    const d = await listDocuments();
    setDocs(d);
    if (d.length && !sel) setSel(d[0]);
  }
  useEffect(() => {
    load();
  }, []);

  const filtered = useMemo(() => {
    const x = q.trim().toLowerCase();
    return x ? docs.filter((d) => d.title.toLowerCase().includes(x)) : docs;
  }, [docs, q]);

  const onUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      await uploadDocument(file.name.replace(/\.[^.]+$/, ""), file);
      await load();
    } finally {
      setUploading(false);
      e.currentTarget.value = "";
    }
  };

  const humanSize = (n: number) => {
    const u = ["B", "KB", "MB", "GB"];
    let i = 0;
    let x = n;
    while (x >= 1024 && i < u.length - 1) {
      x /= 1024;
      i++;
    }
    return `${x.toFixed(1)} ${u[i]}`;
  };

  const remove = async (id: number) => {
    if (!confirm("Delete this document?")) return;
    await deleteDocument(id);
    setSel((s) => (s?.id === id ? null : s));
    await load();
  };

  return (
    <div className="h-100 d-flex">
      {/* LEFT: list/table */}
      <div className="flex-grow-1 p-3 border-end" style={{ minWidth: 520 }}>
        <div className="d-flex align-items-center gap-2 mb-3">
          <div className="btn-group">
            <label className="btn btn-outline-primary btn-sm mb-0">
              {uploading ? "Uploading..." : "Add"}
              <input
                type="file"
                accept="application/pdf"
                className="d-none"
                onChange={onUpload}
                disabled={uploading}
              />
            </label>
          </div>
          <input
            className="form-control"
            placeholder="Search within my library..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>

        <div
          className="table-responsive"
          style={{ maxHeight: "calc(100vh - 140px)", overflow: "auto" }}
        >
          <table className="table table-hover align-middle">
            <thead className="table-light position-sticky top-0">
              <tr>
                <th style={{ width: 32 }}></th>
                <th>Title</th>
                <th style={{ width: 150 }}>Type</th>
                <th style={{ width: 120 }}>Size</th>
                <th style={{ width: 180 }}>Date Added</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((d) => (
                <tr
                  key={d.id}
                  className={sel?.id === d.id ? "table-primary" : ""}
                  onClick={() => setSel(d)}
                  style={{ cursor: "pointer" }}
                >
                  <td>📄</td>
                  <td className="text-truncate" style={{ maxWidth: 520 }}>
                    {d.title}
                  </td>
                  <td>{d.mime?.split("/")[1]?.toUpperCase() || "PDF"}</td>
                  <td>{humanSize(d.size_bytes)}</td>
                  <td>{new Date(d.created_at).toLocaleString()}</td>
                </tr>
              ))}
              {!filtered.length && (
                <tr>
                  <td colSpan={5} className="text-muted py-5 text-center">
                    No documents
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* RIGHT: details panel */}
      <div className="p-3" style={{ width: 360 }}>
        {sel ? (
          <>
            <div className="d-flex align-items-start justify-content-between">
              <h5 className="mb-2">{sel.title}</h5>
              <button
                className="btn btn-sm btn-outline-danger"
                onClick={() => remove(sel.id)}
              >
                Delete
              </button>
            </div>
            <div className="small text-muted mb-3">
              {sel.mime} • {humanSize(sel.size_bytes)} <br />
              Added {new Date(sel.created_at).toLocaleString()}
            </div>

            <div className="vstack gap-2 mb-3">
              <Link className="btn btn-primary" to={`/doc/${sel.id}`}>
                Open
              </Link>
              <button className="btn btn-outline-secondary" disabled>
                Summarize (soon)
              </button>
              <button className="btn btn-outline-secondary" disabled>
                Chatbot (soon)
              </button>
            </div>

            <div className="ratio ratio-16x9 border rounded overflow-hidden">
              <iframe title="preview" src={sel.file} className="w-100 h-100" />
            </div>
          </>
        ) : (
          <div className="text-muted">Select a document to see details</div>
        )}
      </div>
    </div>
  );
}
