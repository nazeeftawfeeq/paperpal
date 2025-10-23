// features/library/LibraryPage.tsx
import { useEffect, useMemo, useRef, useState } from "react";
import type { Document, Folder } from "../../lib/api";
import {
  listDocumentsByFolder,
  uploadDocumentToFolder,
  deleteDocument,
  listFolders,
  createFolder,
  renameFolder,
  deleteFolder,
  bulkUpload,
} from "../../lib/api";
import { Link, useNavigate, useParams } from "react-router-dom";

export default function LibraryPage() {
  const { folderId } = useParams();
  const navigate = useNavigate();
  const currentFolderId = folderId ? Number(folderId) : null;

  const [docs, setDocs] = useState<Document[]>([]);
  const [sel, setSel] = useState<Document | null>(null);
  const [q, setQ] = useState("");
  const [uploading, setUploading] = useState(false);

  const [childFolders, setChildFolders] = useState<Folder[]>([]);
  const [currentFolder, setCurrentFolder] = useState<Folder | null>(null);

  const filesInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const humanSize = (n: number) => {
    const u = ["B", "KB", "MB", "GB"];
    let i = 0,
      x = n;
    while (x >= 1024 && i < u.length - 1) {
      x /= 1024;
      i++;
    }
    return `${x.toFixed(1)} ${u[i]}`;
  };

  async function load() {
    // documents in current folder
    const d = await listDocumentsByFolder(currentFolderId ?? undefined);
    setDocs(d);
    if (d.length && !sel) setSel(d[0]);
    // subfolders of current folder
    const f = await listFolders(currentFolderId ?? undefined);
    setChildFolders(f);
    // naive current folder info (optional: backend endpoint could provide ancestors)
    if (currentFolderId == null) {
      setCurrentFolder(null);
    } else {
      // try to find it among children of root (fallback minimal info)
      const rootKids = await listFolders(null);
      const found = rootKids.find((x) => x.id === currentFolderId) || null;
      setCurrentFolder(found);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folderId]);

  const filtered = useMemo(() => {
    const x = q.trim().toLowerCase();
    return x ? docs.filter((d) => d.title.toLowerCase().includes(x)) : docs;
  }, [docs, q]);

  const onUploadFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files || []);
    if (!fileList.length) return;
    setUploading(true);
    try {
      for (const file of fileList) {
        if (
          file.type !== "application/pdf" &&
          !file.name.toLowerCase().endsWith(".pdf")
        )
          continue;
        await uploadDocumentToFolder(
          file.name.replace(/\.[^.]+$/, ""),
          file,
          currentFolderId
        );
      }
      await load();
    } finally {
      setUploading(false);
      e.currentTarget.value = "";
    }
  };

  const onUploadFolder = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    const pdfs = files.filter(
      (f: any) =>
        f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf")
    );
    const paths = pdfs.map((f: any) => f.webkitRelativePath || f.name);
    setUploading(true);
    try {
      await bulkUpload(pdfs, paths, currentFolderId);
      await load();
    } finally {
      setUploading(false);
      e.currentTarget.value = "";
    }
  };

  const remove = async (id: number) => {
    if (!confirm("Delete this document?")) return;
    await deleteDocument(id);
    setSel((s) => (s?.id === id ? null : s));
    await load();
  };

  const onCreateFolder = async () => {
    const name = prompt("New folder name?");
    if (!name) return;
    await createFolder(name, currentFolderId ?? null);
    await load();
  };

  const onRenameFolder = async (f: Folder) => {
    const name = prompt("Rename folder", f.name);
    if (!name || name === f.name) return;
    await renameFolder(f.id, name);
    await load();
  };

  const onDeleteFolder = async (f: Folder) => {
    if (!confirm(`Delete folder "${f.name}" and all its contents?`)) return;
    await deleteFolder(f.id);
    // If we deleted the folder we were viewing, go to parent/root
    if (currentFolderId === f.id) {
      navigate("/library");
    } else {
      await load();
    }
  };

  return (
    <div className="h-100 d-flex">
      {/* LEFT: list/table + folders */}
      <div className="flex-grow-1 p-3 border-end" style={{ minWidth: 520 }}>
        {/* Toolbar */}
        <div className="d-flex align-items-center gap-2 mb-2">
          <div className="btn-group">
            <button
              className="btn btn-outline-secondary btn-sm"
              onClick={() => navigate("/library")}
            >
              📁 Root
            </button>
            {currentFolder && (
              <span className="btn btn-sm btn-light disabled">
                / {currentFolder.name}
              </span>
            )}
          </div>

          <div className="btn-group ms-auto">
            <button
              className="btn btn-sm btn-outline-primary"
              onClick={onCreateFolder}
            >
              New Folder
            </button>
            <label className="btn btn-sm btn-outline-primary mb-0">
              {uploading ? "Uploading…" : "Upload files"}
              <input
                ref={filesInputRef}
                type="file"
                accept="application/pdf,.pdf"
                className="d-none"
                multiple
                onChange={onUploadFiles}
                disabled={uploading}
              />
            </label>
            <label className="btn btn-sm btn-outline-secondary mb-0">
              Upload folder
              <input
                ref={folderInputRef}
                type="file"
                className="d-none"
                // @ts-ignore - non-standard but supported in Chromium
                webkitdirectory="true"
                multiple
                accept="application/pdf,.pdf"
                onChange={onUploadFolder}
                disabled={uploading}
              />
            </label>
          </div>
        </div>

        {/* Subfolders */}
        <div className="mb-3">
          <div className="d-flex align-items-center justify-content-between">
            <strong>Folders</strong>
            {childFolders.length > 0 && (
              <span className="text-muted small">{childFolders.length}</span>
            )}
          </div>
          {childFolders.length === 0 ? (
            <div className="text-muted small">No subfolders</div>
          ) : (
            <div className="row row-cols-2 row-cols-md-3 g-2 mt-1">
              {childFolders.map((f) => (
                <div className="col" key={f.id}>
                  <div className="card card-body py-2">
                    <div className="d-flex align-items-center justify-content-between">
                      <button
                        className="btn btn-link text-decoration-none p-0"
                        onClick={() => navigate(`/library/f/${f.id}`)}
                      >
                        📁 {f.name}
                      </button>
                      <div className="btn-group btn-group-sm">
                        <button
                          className="btn btn-outline-secondary"
                          onClick={() => onRenameFolder(f)}
                        >
                          Rename
                        </button>
                        <button
                          className="btn btn-outline-danger"
                          onClick={() => onDeleteFolder(f)}
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                    <div className="text-muted small">
                      {f.children_count} folders · {f.documents_count} docs
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Search */}
        <div className="d-flex align-items-center gap-2 mb-2">
          <input
            className="form-control"
            placeholder="Search within this folder..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>

        {/* Docs table */}
        <div
          className="table-responsive"
          style={{ maxHeight: "calc(100vh - 240px)", overflow: "auto" }}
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
