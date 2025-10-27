import { useEffect, useMemo, useRef, useState } from "react";
import type { Document, Folder } from "../../lib/api";
import {
  listDocumentsByFolder,
  uploadDocumentToFolder,
  renameDocument,
  deleteDocument,
  listFolders,
  createFolder,
  renameFolder,
  deleteFolder,
  bulkUpload,
  getFolder,
} from "../../lib/api";
import { Link, useNavigate, useParams } from "react-router-dom";
import { RowMenu } from "./components/RowMenu";
import RenameModal from "./components/RenameModal";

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
  const [renameTarget, setRenameTarget] = useState<Folder | null>(null);
  const [renameDoc, setRenameDoc] = useState<Document | null>(null);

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
    const d = await listDocumentsByFolder(currentFolderId ?? null);
    const f = await listFolders(currentFolderId ?? null);
    setDocs(d);
    setFolders(f);
    if (d.length && !sel) setSel(d[0]);
    if (!d.length) setSel(null);
  }

  useEffect(() => {
    load();
    loadBreadcrumb();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folderId]);

  // Build breadcrumb chain: Root / Parent / Current
  async function loadBreadcrumb() {
    if (currentFolderId === null) {
      setCrumbs([]);
      return;
    }
    const chain: Folder[] = [];
    let cur: number | null = currentFolderId;
    while (cur !== null) {
      const f = await getFolder(cur);
      chain.push(f);
      cur = (f.parent as unknown as number) ?? null;
    }
    chain.reverse();
    setCrumbs(chain);
  }

  // Mixed rows (folders first)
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

  // ---------- Actions ----------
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
      // @ts-ignore webkitRelativePath exists in Chromium
      (f: any) =>
        f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf")
    );
    // @ts-ignore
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

  const onRenameFolder = (f: Folder) => setRenameTarget(f);
  const onRenameDoc = (d: Document) => setRenameDoc(d);

  const onDeleteFolder = async (f: Folder) => {
    if (!confirm(`Delete folder "${f.name}" and ALL of its contents?`)) return;
    await deleteFolder(f.id);
    if (currentFolderId === f.id) navigate("/library");
    else await load();
  };

  // Refresh only what's necessary after a folder rename
  async function refreshAfterFolderRename(renamedFolderId: number) {
    // fetch the renamed folder to know its (new) parent
    const renamed = await getFolder(renamedFolderId);
    const parentId = (renamed.parent as unknown as number) ?? null;

    const tasks: Promise<any>[] = [];

    // If we're currently viewing the *parent* folder, refresh its children list
    if (currentFolderId === parentId) {
      tasks.push(listFolders(currentFolderId).then(setFolders));
    }

    // If the renamed folder appears anywhere in the breadcrumb (we are inside it or deeper),
    // rebuild the breadcrumb to show the new name
    if (crumbs.some((c) => c.id === renamedFolderId)) {
      tasks.push(loadBreadcrumb());
    }

    await Promise.all(tasks);
  }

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
            <label className="btn btn-sm btn-outline-primary mb-0">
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
                <th style={{ width: 56 }}></th>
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
                      <RowMenu
                        kind="folder"
                        onOpen={() => navigate(`/library/f/${r.folder.id}`)}
                        onRename={() => onRenameFolder(r.folder)}
                        onDelete={() => onDeleteFolder(r.folder)}
                      />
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
                      <RowMenu
                        kind="doc"
                        docTo={`/doc/${r.doc.id}`}
                        docState={{ folderId: currentFolderId ?? null }} // ⟵ separate prop
                        onRename={() => onRenameDoc(r.doc)}
                        onDelete={() => removeDoc(r.doc.id)}
                      />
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
              <RowMenu
                kind="doc"
                docTo={`/doc/${sel.id}`}
                docState={{ folderId: currentFolderId ?? null }}
                onDelete={() => removeDoc(sel.id)}
              />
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
      <RenameModal
        open={!!renameTarget}
        title="Rename folder"
        initialValue={renameTarget?.name ?? ""}
        confirmLabel="Save"
        onClose={() => setRenameTarget(null)}
        onConfirm={async (next) => {
          if (!renameTarget) return;

          // Optimistic updates so the UI feels instant
          setFolders((prev) =>
            prev.map((f) =>
              f.id === renameTarget.id ? { ...f, name: next } : f
            )
          );
          setCrumbs((prev) =>
            prev.map((c) =>
              c.id === renameTarget.id ? { ...c, name: next } : c
            )
          );

          await renameFolder(renameTarget.id, next);
          setRenameTarget(null);

          // Targeted refetch (don’t reload everything)
          await refreshAfterFolderRename(renameTarget.id);
        }}
      />

      <RenameModal
        open={!!renameDoc}
        title="Rename PDF"
        initialValue={renameDoc?.title ?? ""}
        confirmLabel="Save"
        onClose={() => setRenameDoc(null)}
        onConfirm={async (next) => {
          if (!renameDoc) return;
          await renameDocument(renameDoc.id, next);
          setRenameDoc(null);
          // keep selection in sync if it was the selected doc
          setSel((s) => (s?.id === renameDoc.id ? { ...s, title: next } : s));
          await load();
        }}
      />
    </div>
  );
}
