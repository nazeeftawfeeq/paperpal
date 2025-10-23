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
  getFolder,
} from "../../lib/api";
import { Link, useNavigate, useParams } from "react-router-dom";

type Row = { kind: "folder"; folder: Folder } | { kind: "doc"; doc: Document };

export default function LibraryPage() {
  const { folderId } = useParams();
  const navigate = useNavigate();
  const currentFolderId = folderId ? Number(folderId) : null;
  const [crumbs, setCrumbs] = useState<Folder[]>([]);

  const [docs, setDocs] = useState<Document[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [sel, setSel] = useState<Document | null>(null);
  const [q, setQ] = useState("");
  const [uploading, setUploading] = useState(false);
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
    // IMPORTANT: pass null at root so API filters to root docs only
    const d = await listDocumentsByFolder(currentFolderId ?? null);
    const f = await listFolders(currentFolderId ?? null);
    setDocs(d);
    setFolders(f);
    if (d.length && !sel) setSel(d[0]);
    if (!d.length) setSel(null);
  }

  useEffect(() => {
    let alive = true;
    (async () => {
      await load();
      if (!alive) return;
      await loadBreadcrumb();
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folderId]);

  // Mixed rows view (folders first)
  const rows: Row[] = useMemo(() => {
    const qx = q.trim().toLowerCase();
    const folderRows: Row[] = folders
      .filter((f) => !qx || f.name.toLowerCase().includes(qx))
      .map((folder) => ({ kind: "folder", folder }));
    const docRows: Row[] = docs
      .filter((d) => !qx || d.title.toLowerCase().includes(qx))
      .map((doc) => ({ kind: "doc", doc }));
    return [...folderRows, ...docRows];
  }, [folders, docs, q]);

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
      // @ts-ignore webkitRelativePath is non-standard but present
      (f: any) =>
        f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf")
    );
    const paths = pdfs.map((f: any) => f.webkitRelativePath || f.name);
    setUploading(true);
    try {
      await bulkUpload(pdfs as File[], paths, currentFolderId);
      await load();
    } finally {
      setUploading(false);
      e.currentTarget.value = "";
    }
  };

  async function loadBreadcrumb() {
    if (currentFolderId === null) {
      setCrumbs([]);
      return;
    }
    const chain: Folder[] = [];
    let cur: number | null = currentFolderId;

    // Walk up parents: current -> ... -> root (null)
    while (cur !== null) {
      const f = await getFolder(cur);
      chain.push(f);
      cur = (f.parent as unknown as number) ?? null;
    }
    chain.reverse(); // root-most first
    setCrumbs(chain);
  }

  const removeDoc = async (id: number) => {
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
    if (!confirm(`Delete folder "${f.name}" and ALL of its contents?`)) return;
    await deleteFolder(f.id);
    // If we deleted what we're looking at, go up a level
    if (currentFolderId === f.id) navigate("/library");
    else await load();
  };

  return (
    <div className="h-100 d-flex">
      {/* LEFT: mixed table */}
      <div className="flex-grow-1 p-3 border-end" style={{ minWidth: 600 }}>
        {/* Breadcrumbs + actions */}
        <div className="d-flex align-items-center justify-content-between mb-2">
          <div className="btn-group">
            <button
              className="btn btn-outline-secondary btn-sm"
              onClick={() => navigate("/library")}
            >
              📁 Root
            </button>

            {crumbs.map((f, idx) => {
              const isLast = idx === crumbs.length - 1;
              return (
                <button
                  key={f.id}
                  className={`btn btn-sm ${
                    isLast ? "btn-light disabled" : "btn-outline-secondary"
                  }`}
                  onClick={() => !isLast && navigate(`/library/f/${f.id}`)}
                >
                  / {f.name}
                </button>
              );
            })}
          </div>

          <div className="btn-group">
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
                // @ts-ignore
                webkitdirectory="true"
                multiple
                accept="application/pdf,.pdf"
                onChange={onUploadFolder}
                disabled={uploading}
              />
            </label>
          </div>
        </div>

        {/* Search */}
        <div className="mb-2">
          <input
            className="form-control"
            placeholder="Search within this folder..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>

        {/* Mixed table */}
        <div
          className="table-responsive"
          style={{ maxHeight: "calc(100vh - 220px)", overflow: "auto" }}
        >
          <table className="table table-hover align-middle">
            <thead className="table-light position-sticky top-0">
              <tr>
                <th style={{ width: 36 }}></th>
                <th>Title</th>
                <th style={{ width: 140 }}>Type</th>
                <th style={{ width: 120 }}>Size</th>
                <th style={{ width: 180 }}>Date Added</th>
                <th style={{ width: 160 }}></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) =>
                r.kind === "folder" ? (
                  <tr key={`f-${r.folder.id}`} style={{ cursor: "pointer" }}>
                    <td>📁</td>
                    <td
                      className="text-truncate"
                      onClick={() => navigate(`/library/f/${r.folder.id}`)}
                    >
                      {r.folder.name}
                    </td>
                    <td>FOLDER</td>
                    <td>-</td>
                    <td>-</td>
                    <td className="text-end">
                      <div className="btn-group btn-group-sm">
                        <button
                          className="btn btn-outline-secondary"
                          onClick={() => onRenameFolder(r.folder)}
                        >
                          Rename
                        </button>
                        <button
                          className="btn btn-outline-danger"
                          onClick={() => onDeleteFolder(r.folder)}
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ) : (
                  <tr
                    key={`d-${r.doc.id}`}
                    className={sel?.id === r.doc.id ? "table-primary" : ""}
                    style={{ cursor: "pointer" }}
                    onClick={() => setSel(r.doc)}
                  >
                    <td>📄</td>
                    <td className="text-truncate" style={{ maxWidth: 520 }}>
                      {r.doc.title}
                    </td>
                    <td>{r.doc.mime?.split("/")[1]?.toUpperCase() || "PDF"}</td>
                    <td>{humanSize(r.doc.size_bytes)}</td>
                    <td>{new Date(r.doc.created_at).toLocaleString()}</td>
                    <td className="text-end">
                      <div className="btn-group btn-group-sm">
                        <Link
                          className="btn btn-primary"
                          to={`/doc/${r.doc.id}`}
                          state={{ folderId: currentFolderId ?? null }}
                        >
                          Open
                        </Link>
                        <button
                          className="btn btn-outline-danger"
                          onClick={() => removeDoc(r.doc.id)}
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              )}

              {!rows.length && (
                <tr>
                  <td colSpan={6} className="text-muted py-5 text-center">
                    Empty
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* RIGHT: details */}
      <div className="p-3" style={{ width: 360 }}>
        {sel ? (
          <>
            <div className="d-flex align-items-start justify-content-between">
              <h5 className="mb-2">{sel.title}</h5>
              <button
                className="btn btn-sm btn-outline-danger"
                onClick={() => removeDoc(sel.id)}
              >
                Delete
              </button>
            </div>
            <div className="small text-muted mb-3">
              {sel.mime} • {humanSize(sel.size_bytes)} <br />
              Added {new Date(sel.created_at).toLocaleString()}
            </div>

            <div className="vstack gap-2 mb-3">
              <Link
                className="btn btn-primary"
                to={`/doc/${sel.id}`}
                state={{ folderId: currentFolderId ?? null }}
              >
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
