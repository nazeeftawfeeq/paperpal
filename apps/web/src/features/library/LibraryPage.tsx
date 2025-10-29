import { useEffect, useMemo, useRef, useState } from "react";
import type { Document, Folder } from "../../lib/api";
import {
  listDocumentsByFolder,
  uploadDocumentToFolder,
  moveDocument,
  renameDocument,
  deleteDocument,
  listFolders,
  createFolder,
  renameFolder,
  deleteFolder,
  bulkUpload,
  getFolder,
  moveFolder,
} from "../../lib/api";
import { Link, useNavigate, useParams } from "react-router-dom";
import { RowMenu } from "./components/RowMenu";
import RenameModal from "./components/RenameModal";
import ContextMenu from "./components/ContextMenu";
import MoveModal from "./components/MoveModal";
import {
  FolderPlus,
  Upload,
  FolderUp,
  CheckSquare,
  Home,
  Folder as FolderIcon,
  FileText,
} from "lucide-react";

type Row = { kind: "folder"; folder: Folder } | { kind: "doc"; doc: Document };

export default function LibraryPage() {
  const { folderId } = useParams();
  const navigate = useNavigate();
  const currentFolderId = folderId ? Number(folderId) : null;

  const [crumbs, setCrumbs] = useState<Folder[]>([]);
  const [docs, setDocs] = useState<Document[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [sel, setSel] = useState<Document | null>(null);
  const [focusedRow, setFocusedRow] = useState<Row | null>(null);
  const [q, setQ] = useState("");
  const [uploading, setUploading] = useState(false);
  const [renameTarget, setRenameTarget] = useState<Folder | null>(null);
  const [renameDoc, setRenameDoc] = useState<Document | null>(null);
  const [moveDoc, setMoveDoc] = useState<Document | null>(null);
  // rename to avoid shadowing the imported API (moveFolderApi)
  const [moveFolderTarget, setMoveFolderTarget] = useState<Folder | null>(null);

  // Multi-select
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedItems, setSelectedItems] = useState<
    Array<{ kind: "doc" | "folder"; id: number }>
  >([]);
  const [moveBulk, setMoveBulk] = useState(false);

  // Context menu
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    row: Row;
  } | null>(null);

  const filesInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const clickTimerRef = useRef<number | null>(null);
  const lastClickRef = useRef<{ row: Row; time: number } | null>(null);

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
    // reset selection state when navigating
    setSelectionMode(false);
    setSelectedItems([]);
    setFocusedRow(null);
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

  // --- Selection helpers ---
  const isSelected = (kind: "doc" | "folder", id: number) =>
    selectedItems.some((x) => x.kind === kind && x.id === id);

  const toggleSelect = (kind: "doc" | "folder", id: number) => {
    setSelectedItems((prev) => {
      const exists = prev.some((x) => x.kind === kind && x.id === id);
      if (exists) return prev.filter((x) => !(x.kind === kind && x.id === id));
      return [...prev, { kind, id }];
    });
  };

  const clearSelection = () => setSelectedItems([]);

  const selectedFolderIds = useMemo(
    () => selectedItems.filter((x) => x.kind === "folder").map((x) => x.id),
    [selectedItems]
  );
  const selectedDocIds = useMemo(
    () => selectedItems.filter((x) => x.kind === "doc").map((x) => x.id),
    [selectedItems]
  );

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
    setFocusedRow((r) => (r?.kind === "doc" && r.doc.id === id ? null : r));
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
    setFocusedRow((r) =>
      r?.kind === "folder" && r.folder.id === f.id ? null : r
    );
    if (currentFolderId === f.id) navigate("/library");
    else await load();
  };

  // Refresh only what's necessary after a folder rename
  async function refreshAfterFolderRename(renamedFolderId: number) {
    const renamed = await getFolder(renamedFolderId);
    const parentId = (renamed.parent as unknown as number) ?? null;

    const tasks: Promise<any>[] = [];

    if (currentFolderId === parentId) {
      tasks.push(listFolders(currentFolderId).then(setFolders));
    }

    if (crumbs.some((c) => c.id === renamedFolderId)) {
      tasks.push(loadBreadcrumb());
    }

    await Promise.all(tasks);
  }

  // --- Row single/double click (preserves your original behavior) ---
  const handleRowClick = (row: Row, e: React.MouseEvent) => {
    // if context menu is open, just close it
    if (contextMenu) {
      setContextMenu(null);
      e.stopPropagation();
      return;
    }

    e.stopPropagation();

    // In selection mode, clicking toggles selection
    if (selectionMode) {
      if (row.kind === "folder") toggleSelect("folder", row.folder.id);
      else toggleSelect("doc", row.doc.id);
      return;
    }

    // Normal focus & open
    const isAlreadyFocused =
      (row.kind === "folder" &&
        focusedRow?.kind === "folder" &&
        row.folder.id === focusedRow.folder.id) ||
      (row.kind === "doc" &&
        focusedRow?.kind === "doc" &&
        row.doc.id === focusedRow.doc.id);

    if (isAlreadyFocused) {
      if (clickTimerRef.current) {
        clearTimeout(clickTimerRef.current);
        clickTimerRef.current = null;
      }
      if (row.kind === "folder") {
        setSel(null);
        setFocusedRow(null);
        navigate(`/library/f/${row.folder.id}`);
      } else {
        navigate(`/doc/${row.doc.id}`, {
          state: { folderId: currentFolderId ?? null },
        });
      }
      lastClickRef.current = null;
    } else {
      const now = Date.now();
      const lastClick = lastClickRef.current;
      const isDoubleClick =
        lastClick &&
        now - lastClick.time < 300 &&
        ((row.kind === "folder" &&
          lastClick.row.kind === "folder" &&
          row.folder.id === lastClick.row.folder.id) ||
          (row.kind === "doc" &&
            lastClick.row.kind === "doc" &&
            row.doc.id === lastClick.row.doc.id));

      if (isDoubleClick) {
        if (clickTimerRef.current) {
          clearTimeout(clickTimerRef.current);
          clickTimerRef.current = null;
        }
        if (row.kind === "folder") {
          setSel(null);
          setFocusedRow(null);
          navigate(`/library/f/${row.folder.id}`);
        } else {
          navigate(`/doc/${row.doc.id}`, {
            state: { folderId: currentFolderId ?? null },
          });
        }
        lastClickRef.current = null;
      } else {
        lastClickRef.current = { row, time: now };
        if (clickTimerRef.current) clearTimeout(clickTimerRef.current);
        clickTimerRef.current = window.setTimeout(() => {
          setFocusedRow(row);
          if (row.kind === "doc") setSel(row.doc);
          else setSel(null);
          clickTimerRef.current = null;
        }, 300);
      }
    }
  };

  // Right click -> context menu (disabled in selection mode)
  const handleContextMenu = (row: Row, e: React.MouseEvent) => {
    if (selectionMode) return; // no context menu while selecting
    e.preventDefault();
    e.stopPropagation();

    if (contextMenu) {
      setContextMenu(null);
      return;
    }

    setContextMenu({ x: e.clientX, y: e.clientY, row });
    setFocusedRow(row);
    if (row.kind === "doc") setSel(row.doc);
  };

  const handleEmptySpaceClick = (e: React.MouseEvent) => {
    if (contextMenu) {
      setContextMenu(null);
      return;
    }
    const target = e.target as HTMLElement;
    if (
      target.closest("button") ||
      target.closest("a") ||
      target.closest("input") ||
      target.closest("svg")
    ) {
      return;
    }
    if (!selectionMode) {
      setFocusedRow(null);
      setSel(null);
    }
  };

  // Close context menu on any click
  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const timer = setTimeout(() => {
      document.addEventListener("click", close);
      document.addEventListener("contextmenu", close);
    }, 0);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("click", close);
      document.removeEventListener("contextmenu", close);
    };
  }, [contextMenu]);

  const isRowFocused = (row: Row) => {
    if (!focusedRow) return false;
    if (row.kind === "folder" && focusedRow.kind === "folder") {
      return row.folder.id === focusedRow.folder.id;
    }
    if (row.kind === "doc" && focusedRow.kind === "doc") {
      return row.doc.id === focusedRow.doc.id;
    }
    return false;
  };

  // Bulk delete
  const bulkDelete = async () => {
    if (!selectedItems.length) return;
    if (
      !confirm(
        `Delete ${selectedItems.length} item(s)? Folders will delete all contents.`
      )
    )
      return;
    // Do docs first, then folders
    const docIds = selectedItems
      .filter((i) => i.kind === "doc")
      .map((i) => i.id);
    const folderIds = selectedItems
      .filter((i) => i.kind === "folder")
      .map((i) => i.id);

    await Promise.all(docIds.map((id) => deleteDocument(id)));
    await Promise.all(folderIds.map((id) => deleteFolder(id)));

    clearSelection();
    await load();
  };

  return (
    <div className="h-100 d-flex">
      {/* LEFT: mixed table */}
      <div className="flex-grow-1 p-3 border-end" style={{ minWidth: 600 }}>
        {/* Breadcrumbs + actions */}
        <div className="d-flex align-items-center justify-content-between mb-3">
          {/* Breadcrumbs */}
          <nav aria-label="breadcrumb">
            <ol
              className="breadcrumb mb-0 d-flex align-items-center"
              style={{ fontSize: "0.9375rem" }}
            >
              <li className="breadcrumb-item">
                <button
                  className="btn btn-link text-decoration-none p-0 d-flex align-items-center"
                  onClick={() => {
                    setSel(null);
                    setFocusedRow(null);
                    navigate("/library");
                  }}
                  style={{
                    color: currentFolderId === null ? "#212529" : "#0d6efd",
                    fontWeight: currentFolderId === null ? 600 : 400,
                  }}
                >
                  <Home size={16} className="me-1" strokeWidth={2} />
                  Home
                </button>
              </li>

              {crumbs.map((f, idx) => {
                const isLast = idx === crumbs.length - 1;
                return (
                  <li
                    key={f.id}
                    className={`breadcrumb-item ${isLast ? "active" : ""}`}
                  >
                    {isLast ? (
                      <span style={{ fontWeight: 600 }}>{f.name}</span>
                    ) : (
                      <button
                        className="btn btn-link text-decoration-none p-0"
                        onClick={() => {
                          setSel(null);
                          setFocusedRow(null);
                          navigate(`/library/f/${f.id}`);
                        }}
                        style={{ color: "#0d6efd" }}
                      >
                        {f.name}
                      </button>
                    )}
                  </li>
                );
              })}
            </ol>
          </nav>

          {/* Action buttons */}
          <div className="d-flex align-items-center gap-2">
            <button
              className="btn btn-sm btn-outline-secondary d-flex align-items-center gap-1"
              onClick={onCreateFolder}
              style={{
                height: 32,
                padding: "0 12px",
                borderRadius: 6,
                fontSize: "0.875rem",
              }}
            >
              <FolderPlus size={15} strokeWidth={2} />
              <span>New Folder</span>
            </button>

            <label
              className="btn btn-sm btn-outline-secondary d-flex align-items-center gap-1 mb-0"
              style={{
                height: 32,
                padding: "0 12px",
                borderRadius: 6,
                fontSize: "0.875rem",
                cursor: uploading ? "not-allowed" : "pointer",
              }}
            >
              <Upload size={15} strokeWidth={2} />
              <span>{uploading ? "Uploading…" : "Upload Files"}</span>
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

            <label
              className="btn btn-sm btn-outline-secondary d-flex align-items-center gap-1 mb-0"
              style={{
                height: 32,
                padding: "0 12px",
                borderRadius: 6,
                fontSize: "0.875rem",
                cursor: uploading ? "not-allowed" : "pointer",
              }}
            >
              <FolderUp size={15} strokeWidth={2} />
              <span>Upload Folder</span>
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

            <div
              style={{
                width: 1,
                height: 20,
                backgroundColor: "#dee2e6",
                margin: "0 6px",
              }}
            />

            <button
              className={`btn btn-sm d-flex align-items-center gap-1 ${
                selectionMode ? "btn-primary" : "btn-outline-secondary"
              }`}
              onClick={() => {
                setSelectionMode(!selectionMode);
                setSelectedItems([]);
                setContextMenu(null);
              }}
              style={{
                height: 32,
                padding: "0 12px",
                borderRadius: 6,
                fontSize: "0.875rem",
              }}
            >
              <CheckSquare size={15} strokeWidth={2} />
              <span>{selectionMode ? "Done" : "Select"}</span>
            </button>
          </div>
        </div>

        {/* Bulk action bar */}
        {selectionMode && selectedItems.length > 0 && (
          <div
            className="alert alert-primary d-flex align-items-center justify-content-between mb-3"
            style={{ padding: "10px 16px" }}
          >
            <div>
              <strong>{selectedItems.length}</strong> item
              {selectedItems.length !== 1 ? "s" : ""} selected
            </div>
            <div className="d-flex gap-2">
              <button
                className="btn btn-sm btn-primary"
                onClick={() => setMoveBulk(true)}
              >
                Move to…
              </button>
              <button className="btn btn-sm btn-danger" onClick={bulkDelete}>
                Delete
              </button>
              <button
                className="btn btn-sm btn-outline-secondary"
                onClick={clearSelection}
              >
                Clear
              </button>
            </div>
          </div>
        )}

        {/* Search */}
        <div className="mb-3">
          <input
            className="form-control"
            placeholder="Search within this folder..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
            style={{ fontSize: "0.9375rem" }}
          />
        </div>

        {/* Mixed table */}
        <div
          className="table-responsive"
          style={{
            maxHeight: "calc(100vh - 260px)",
            overflow: "auto",
            position: "relative",
          }}
          onClick={handleEmptySpaceClick}
        >
          <table
            className="table table-hover align-middle"
            onClick={handleEmptySpaceClick}
          >
            <thead className="table-light position-sticky top-0">
              <tr>
                {/* checkbox col when selecting */}
                <th style={{ width: 36 }}>
                  {selectionMode ? (
                    <input
                      type="checkbox"
                      aria-label="Select all visible"
                      checked={
                        rows.length > 0 &&
                        rows.every((r) =>
                          r.kind === "folder"
                            ? isSelected("folder", r.folder.id)
                            : isSelected("doc", r.doc.id)
                        )
                      }
                      onChange={(e) => {
                        if (e.target.checked) {
                          const all = rows.map((r) =>
                            r.kind === "folder"
                              ? { kind: "folder" as const, id: r.folder.id }
                              : { kind: "doc" as const, id: r.doc.id }
                          );
                          setSelectedItems(all);
                        } else {
                          setSelectedItems([]);
                        }
                      }}
                    />
                  ) : null}
                </th>
                <th>Title</th>
                <th style={{ width: 140 }}>Type</th>
                <th style={{ width: 120 }}>Size</th>
                <th style={{ width: 180 }}>Date Added</th>
                <th style={{ width: 56 }}></th>
              </tr>
            </thead>
            <tbody onClick={handleEmptySpaceClick}>
              {rows.map((r) =>
                r.kind === "folder" ? (
                  <tr
                    key={`f-${r.folder.id}`}
                    className={
                      selectionMode
                        ? isSelected("folder", r.folder.id)
                          ? "table-primary"
                          : ""
                        : isRowFocused(r)
                        ? "table-active"
                        : ""
                    }
                    style={{ cursor: "pointer" }}
                    onClick={(e) => handleRowClick(r, e)}
                    onContextMenu={(e) => handleContextMenu(r, e)}
                  >
                    <td>
                      {selectionMode ? (
                        <input
                          type="checkbox"
                          checked={isSelected("folder", r.folder.id)}
                          onChange={() => toggleSelect("folder", r.folder.id)}
                          onClick={(e) => e.stopPropagation()}
                        />
                      ) : (
                        <FolderIcon
                          size={20}
                          className="text-warning"
                          fill="currentColor"
                          style={{ opacity: 0.8 }}
                        />
                      )}
                    </td>
                    <td className="text-truncate">{r.folder.name}</td>
                    <td>FOLDER</td>
                    <td>-</td>
                    <td>-</td>
                    <td className="text-end">
                      {!selectionMode && (
                        <RowMenu
                          kind="folder"
                          onOpen={() => {
                            setSel(null);
                            setFocusedRow(null);
                            navigate(`/library/f/${r.folder.id}`);
                          }}
                          onRename={() => onRenameFolder(r.folder)}
                          onDelete={() => onDeleteFolder(r.folder)}
                          onMove={() => setMoveFolderTarget(r.folder)}
                        />
                      )}
                    </td>
                  </tr>
                ) : (
                  <tr
                    key={`d-${r.doc.id}`}
                    className={
                      selectionMode
                        ? isSelected("doc", r.doc.id)
                          ? "table-primary"
                          : ""
                        : sel?.id === r.doc.id
                        ? "table-primary"
                        : isRowFocused(r)
                        ? "table-active"
                        : ""
                    }
                    style={{ cursor: "pointer" }}
                    onClick={(e) => handleRowClick(r, e)}
                    onContextMenu={(e) => handleContextMenu(r, e)}
                  >
                    <td>
                      {selectionMode ? (
                        <input
                          type="checkbox"
                          checked={isSelected("doc", r.doc.id)}
                          onChange={() => toggleSelect("doc", r.doc.id)}
                          onClick={(e) => e.stopPropagation()}
                        />
                      ) : (
                        <FileText
                          size={20}
                          className="text-danger"
                          style={{ opacity: 0.8 }}
                        />
                      )}
                    </td>
                    <td className="text-truncate" style={{ maxWidth: 520 }}>
                      {r.doc.title}
                    </td>
                    <td>{r.doc.mime?.split("/")[1]?.toUpperCase() || "PDF"}</td>
                    <td>{humanSize(r.doc.size_bytes)}</td>
                    <td>{new Date(r.doc.created_at).toLocaleString()}</td>
                    <td className="text-end">
                      {!selectionMode && (
                        <RowMenu
                          kind="doc"
                          docTo={`/doc/${r.doc.id}`}
                          docState={{ folderId: currentFolderId ?? null }}
                          onRename={() => onRenameDoc(r.doc)}
                          onDelete={() => removeDoc(r.doc.id)}
                          onMove={() => setMoveDoc(r.doc)}
                        />
                      )}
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
              {!selectionMode && (
                <RowMenu
                  kind="doc"
                  docTo={`/doc/${sel.id}`}
                  docState={{ folderId: currentFolderId ?? null }}
                  onRename={() => onRenameDoc(sel)}
                  onDelete={() => removeDoc(sel.id)}
                />
              )}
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

      {/* Context Menu */}
      {contextMenu && !selectionMode && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          row={contextMenu.row}
          onOpen={() => {
            if (contextMenu.row.kind === "folder") {
              setSel(null);
              setFocusedRow(null);
              navigate(`/library/f/${contextMenu.row.folder.id}`);
            } else {
              navigate(`/doc/${contextMenu.row.doc.id}`, {
                state: { folderId: currentFolderId ?? null },
              });
            }
            setContextMenu(null);
          }}
          onRename={() => {
            if (contextMenu.row.kind === "folder") {
              onRenameFolder(contextMenu.row.folder);
            } else {
              onRenameDoc(contextMenu.row.doc);
            }
            setContextMenu(null);
          }}
          onDelete={() => {
            if (contextMenu.row.kind === "folder") {
              onDeleteFolder(contextMenu.row.folder);
            } else {
              removeDoc(contextMenu.row.doc.id);
            }
            setContextMenu(null);
          }}
          onMove={() => {
            if (contextMenu.row.kind === "doc") {
              setMoveDoc(contextMenu.row.doc);
            } else {
              setMoveFolderTarget(contextMenu.row.folder);
            }
            setContextMenu(null);
          }}
          currentFolderId={currentFolderId}
        />
      )}

      {/* Rename modals */}
      <RenameModal
        open={!!renameTarget}
        title="Rename folder"
        initialValue={renameTarget?.name ?? ""}
        confirmLabel="Save"
        onClose={() => setRenameTarget(null)}
        onConfirm={async (next) => {
          if (!renameTarget) return;

          // Optimistic updates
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

          // Targeted refetch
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

      {/* Single-item Move */}
      <MoveModal
        open={!!moveDoc}
        currentFolderId={currentFolderId ?? null}
        disabledFolderIds={[]}
        onClose={() => setMoveDoc(null)}
        onConfirm={async (destId) => {
          if (!moveDoc) return;
          const same = (moveDoc.folder ?? null) === (destId ?? null);
          if (same) {
            setMoveDoc(null);
            return;
          }
          await moveDocument(moveDoc.id, destId ?? null);
          setMoveDoc(null);
          await load();
        }}
      />

      {/* Single Folder Move */}
      <MoveModal
        open={!!moveFolderTarget}
        currentFolderId={currentFolderId ?? null}
        disabledFolderIds={moveFolderTarget ? [moveFolderTarget.id] : []}
        onClose={() => setMoveFolderTarget(null)}
        onConfirm={async (destId) => {
          if (!moveFolderTarget) return;
          // parent may be stored as number or null; normalize for comparison
          const parentId =
            (moveFolderTarget.parent as unknown as number) ?? null;
          const same = parentId === (destId ?? null);
          if (same) {
            setMoveFolderTarget(null);
            return;
          }
          // Guard: don't allow moving into itself
          if (destId === moveFolderTarget.id) {
            alert("You can't move a folder into itself.");
            setMoveFolderTarget(null);
            return;
          }
          // Use the imported API alias
          await moveFolder(moveFolderTarget.id, destId ?? null);
          setMoveFolderTarget(null);
          await load();
        }}
      />

      {/* Bulk Move */}
      <MoveModal
        open={moveBulk}
        currentFolderId={currentFolderId ?? null}
        disabledFolderIds={selectedFolderIds}
        onClose={() => setMoveBulk(false)}
        onConfirm={async (destId) => {
          // UI guard: don't allow moving into one of selected folders
          if (destId !== null && selectedFolderIds.includes(destId)) {
            alert("You can't move items into one of the selected folders.");
            return;
          }

          // Move docs
          const docMoves = selectedDocIds.map((id) =>
            moveDocument(id, destId ?? null)
          );
          // Move folders
          const folderMoves = selectedFolderIds.map((id) =>
            moveFolder(id, destId ?? null)
          );

          await Promise.all([...docMoves, ...folderMoves]);
          setMoveBulk(false);
          clearSelection();
          await load();
        }}
      />
    </div>
  );
}
