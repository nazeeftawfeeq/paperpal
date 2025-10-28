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
  // 🔽 make sure you export this in lib/api.ts (PATCH /folders/:id/ { parent })
  moveFolder,
} from "../../lib/api";
import { Link, useNavigate, useParams } from "react-router-dom";
import { RowMenu } from "./components/RowMenu";
import RenameModal from "./components/RenameModal";
import ContextMenu from "./components/ContextMenu";
import MoveModal from "./components/MoveModal";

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

  // Multi-select state
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedItems, setSelectedItems] = useState<
    Array<{ kind: "doc" | "folder"; id: number }>
  >([]);
  const [moveBulk, setMoveBulk] = useState(false);

  // Context menu state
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
    // exit selection when switching folders
    setSelectionMode(false);
    setSelectedItems([]);
    setFocusedRow(null);
    setSel(null);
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

  // ---------- Multi-select helpers ----------
  const isSelected = (kind: "doc" | "folder", id: number) =>
    selectedItems.some((x) => x.kind === kind && x.id === id);

  const toggleSelect = (kind: "doc" | "folder", id: number) => {
    setSelectedItems((prev) =>
      prev.some((x) => x.kind === kind && x.id === id)
        ? prev.filter((x) => !(x.kind === kind && x.id === id))
        : [...prev, { kind, id }]
    );
  };

  const clearSelection = () => setSelectedItems([]);
  const exitSelectionMode = () => {
    setSelectionMode(false);
    clearSelection();
  };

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

  // Handle single/double click
  const handleRowClick = (row: Row, e: React.MouseEvent) => {
    // If context menu is open, just close it and do nothing else
    if (contextMenu) {
      setContextMenu(null);
      e.stopPropagation();
      return;
    }
    e.stopPropagation();

    // In selection mode: toggle selected
    if (selectionMode) {
      if (row.kind === "folder") toggleSelect("folder", row.folder.id);
      else toggleSelect("doc", row.doc.id);
      return;
    }

    // Check if this row is already focused
    const isAlreadyFocused =
      (row.kind === "folder" &&
        focusedRow?.kind === "folder" &&
        row.folder.id === focusedRow.folder.id) ||
      (row.kind === "doc" &&
        focusedRow?.kind === "doc" &&
        row.doc.id === focusedRow.doc.id);

    if (isAlreadyFocused) {
      // Already focused - single click opens
      if (clickTimerRef.current) {
        clearTimeout(clickTimerRef.current);
        clickTimerRef.current = null;
      }

      if (row.kind === "folder") {
        setSel(null); // Clear selection when opening folder
        setFocusedRow(null);
        navigate(`/library/f/${row.folder.id}`);
      } else {
        navigate(`/doc/${row.doc.id}`, {
          state: { folderId: currentFolderId ?? null },
        });
      }

      lastClickRef.current = null;
    } else {
      // Not focused yet - check for double click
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
        // Double click - open
        if (clickTimerRef.current) {
          clearTimeout(clickTimerRef.current);
          clickTimerRef.current = null;
        }

        if (row.kind === "folder") {
          setSel(null); // Clear selection when opening folder
          setFocusedRow(null);
          navigate(`/library/f/${row.folder.id}`);
        } else {
          navigate(`/doc/${row.doc.id}`, {
            state: { folderId: currentFolderId ?? null },
          });
        }

        lastClickRef.current = null;
      } else {
        // Single click on unfocused item - focus it
        lastClickRef.current = { row, time: now };

        if (clickTimerRef.current) {
          clearTimeout(clickTimerRef.current);
        }

        clickTimerRef.current = window.setTimeout(() => {
          setFocusedRow(row);
          if (row.kind === "doc") {
            setSel(row.doc);
          } else {
            setSel(null); // Clear doc selection when focusing folder
          }
          clickTimerRef.current = null;
        }, 300);
      }
    }
  };

  // Handle right click
  const handleContextMenu = (row: Row, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();

    if (selectionMode) return; // disable context menu in selection mode

    // If context menu is already open, close it first
    if (contextMenu) {
      setContextMenu(null);
      return;
    }

    setContextMenu({ x: e.clientX, y: e.clientY, row });
    setFocusedRow(row);
    if (row.kind === "doc") {
      setSel(row.doc);
    }
  };

  // Handle clicking empty space
  const handleEmptySpaceClick = (e: React.MouseEvent) => {
    // If context menu is open, just close it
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

    const closeContextMenu = () => setContextMenu(null);

    const timer = setTimeout(() => {
      document.addEventListener("click", closeContextMenu);
      document.addEventListener("contextmenu", closeContextMenu);
    }, 0);

    return () => {
      clearTimeout(timer);
      document.removeEventListener("click", closeContextMenu);
      document.removeEventListener("contextmenu", closeContextMenu);
    };
  }, [contextMenu]);

  // Helper to check if a row is focused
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
  const handleBulkDelete = async () => {
    if (selectedItems.length === 0) return;
    const foldersSel = selectedItems
      .filter((x) => x.kind === "folder")
      .map((x) => x.id);
    const docsSel = selectedItems
      .filter((x) => x.kind === "doc")
      .map((x) => x.id);

    const msg =
      `Delete ${selectedItems.length} item(s)` +
      (foldersSel.length
        ? ` (${foldersSel.length} folder${foldersSel.length > 1 ? "s" : ""})`
        : "") +
      (docsSel.length
        ? ` (${docsSel.length} file${docsSel.length > 1 ? "s" : ""})`
        : "") +
      `?`;

    if (!confirm(msg)) return;

    await Promise.all([
      ...docsSel.map((id) => deleteDocument(id)),
      ...foldersSel.map((id) => deleteFolder(id)),
    ]);

    clearSelection();
    await load();
  };

  return (
    <div className="h-100 d-flex">
      {/* LEFT: mixed table */}
      <div className="flex-grow-1 p-3 border-end" style={{ minWidth: 600 }}>
        {/* Breadcrumbs + actions OR selection toolbar */}
        <div className="d-flex align-items-center justify-content-between mb-2">
          {!selectionMode ? (
            <>
              <div className="btn-group">
                <button
                  className="btn btn-outline-secondary btn-sm"
                  onClick={() => {
                    setSel(null);
                    setFocusedRow(null);
                    navigate("/library");
                  }}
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
                      onClick={() => {
                        if (!isLast) {
                          setSel(null);
                          setFocusedRow(null);
                          navigate(`/library/f/${f.id}`);
                        }
                      }}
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
                <button
                  className="btn btn-sm btn-secondary"
                  onClick={() => setSelectionMode(true)}
                >
                  Select
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="small">
                <strong>{selectedItems.length}</strong> selected
              </div>
              <div className="d-flex gap-2">
                <button
                  className="btn btn-sm btn-primary"
                  disabled={selectedItems.length === 0}
                  onClick={() => setMoveBulk(true)}
                >
                  Move to…
                </button>
                <button
                  className="btn btn-sm btn-danger"
                  disabled={selectedItems.length === 0}
                  onClick={handleBulkDelete}
                >
                  Delete
                </button>
                <button
                  className="btn btn-sm btn-outline-secondary"
                  onClick={exitSelectionMode}
                >
                  Cancel
                </button>
              </div>
            </>
          )}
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
          style={{
            maxHeight: "calc(100vh - 220px)",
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
                <th style={{ width: 36 }}>
                  {selectionMode ? (
                    <input
                      type="checkbox"
                      className="form-check-input"
                      checked={
                        selectedItems.length > 0 &&
                        selectedItems.length === rows.length
                      }
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedItems(
                            rows.map((r) =>
                              r.kind === "doc"
                                ? { kind: "doc", id: r.doc.id }
                                : { kind: "folder", id: r.folder.id }
                            )
                          );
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
                      selectionMode && isSelected("folder", r.folder.id)
                        ? "table-active"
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
                          className="form-check-input"
                          checked={isSelected("folder", r.folder.id)}
                          onChange={(e) => {
                            e.stopPropagation();
                            toggleSelect("folder", r.folder.id);
                          }}
                          onClick={(e) => e.stopPropagation()}
                        />
                      ) : (
                        "📁"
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
                        />
                      )}
                    </td>
                  </tr>
                ) : (
                  <tr
                    key={`d-${r.doc.id}`}
                    className={
                      selectionMode && isSelected("doc", r.doc.id)
                        ? "table-primary"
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
                          className="form-check-input"
                          checked={isSelected("doc", r.doc.id)}
                          onChange={(e) => {
                            e.stopPropagation();
                            toggleSelect("doc", r.doc.id);
                          }}
                          onClick={(e) => e.stopPropagation()}
                        />
                      ) : (
                        "📄"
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

      {/* Context Menu - disabled in selection mode */}
      {!selectionMode && contextMenu && (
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
            if (contextMenu.row.kind === "doc") setMoveDoc(contextMenu.row.doc);
            setContextMenu(null);
          }}
          currentFolderId={currentFolderId}
        />
      )}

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

          // Targeted refetch (don't reload everything)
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
        onClose={() => setMoveDoc(null)}
        onConfirm={async (destId) => {
          if (!moveDoc) return;
          const same = (moveDoc.folder ?? null) === (destId ?? null);
          if (same) return;

          const leavingThisView =
            (currentFolderId ?? null) !== (destId ?? null);
          if (leavingThisView) {
            setSel((s) => (s?.id === moveDoc.id ? null : s));
            setFocusedRow((r) =>
              r?.kind === "doc" && r.doc.id === moveDoc.id ? null : r
            );
          }

          await moveDocument(moveDoc.id, destId ?? null);
          setMoveDoc(null);
          await load();
        }}
      />

      {/* Bulk Move */}
      <MoveModal
        open={moveBulk}
        currentFolderId={currentFolderId ?? null}
        onClose={() => setMoveBulk(false)}
        onConfirm={async (destId) => {
          const docsSel = selectedItems
            .filter((x) => x.kind === "doc")
            .map((x) => x.id);
          const foldersSel = selectedItems
            .filter((x) => x.kind === "folder")
            .map((x) => x.id);

          await Promise.all([
            ...docsSel.map((id) => moveDocument(id, destId ?? null)),
            ...foldersSel.map((id) => moveFolder(id, destId ?? null)),
          ]);

          setMoveBulk(false);
          clearSelection();
          await load();
        }}
      />
    </div>
  );
}
