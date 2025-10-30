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
import { Link, useNavigate, useParams, useLocation } from "react-router-dom";
import { RowMenu } from "./components/RowMenu";
import RenameModal from "./components/RenameModal";
import ContextMenu from "./components/ContextMenu";
import MoveModal from "./components/MoveModal";
import ShareModal from "./components/ShareModal";

import {
  FolderPlus,
  Upload,
  FolderUp,
  CheckSquare,
  Home,
  Folder as FolderIcon,
  FileText,
  ChevronLeft,
  ChevronRight,
  Share2,
  Users,
  PanelRightClose,
  PanelRightOpen,
} from "lucide-react";

type Row = { kind: "folder"; folder: Folder } | { kind: "doc"; doc: Document };
type ViewMode = "home" | "shared-by-me" | "shared-with-me";

export default function LibraryPage() {
  const { folderId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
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
  const [moveFolderTarget, setMoveFolderTarget] = useState<Folder | null>(null);
  const [shareTarget, setShareTarget] = useState<{
    kind: "folder" | "document";
    id: number;
    name: string;
  } | null>(null);

  // Sidebar state
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>("home");
  const [detailsPanelOpen, setDetailsPanelOpen] = useState(false);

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

  // Restore viewMode from location state (e.g., coming back from viewer)
  useEffect(() => {
    const state = location.state as any;
    if (state?.viewMode) {
      console.log(
        "[LibraryPage] Restoring viewMode from location.state:",
        state.viewMode
      );
      setViewMode(state.viewMode);
    }
  }, [location.state]);

  // Auto-detect viewMode from breadcrumbs when navigating to a folder
  useEffect(() => {
    if (crumbs.length > 0 && currentFolderId) {
      // Check if any folder in breadcrumb is shared (not owned)
      const hasSharedFolder = crumbs.some(
        (c) => c.my_role && c.my_role !== "owner"
      );
      if (hasSharedFolder && viewMode !== "shared-with-me") {
        console.log(
          "[LibraryPage] Detected shared folder in breadcrumb, switching to shared-with-me"
        );
        setViewMode("shared-with-me");
      }
    }
  }, [crumbs, currentFolderId]);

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

  const getRoleBadge = (role: string | null | undefined) => {
    if (!role || role === "owner") return null;

    const badges = {
      viewer: { icon: "👁️", text: "View", color: "info" },
      commenter: { icon: "💬", text: "Comment", color: "warning" },
      editor: { icon: "✏️", text: "Edit", color: "success" },
    };

    const badge = badges[role as keyof typeof badges];
    if (!badge) return null;

    return (
      <span
        className={`badge bg-${badge.color} ms-2`}
        style={{ fontSize: "0.7rem" }}
      >
        {badge.icon} {badge.text}
      </span>
    );
  };

  async function load() {
    console.log(
      "[LibraryPage] Loading with viewMode:",
      viewMode,
      "folderId:",
      currentFolderId
    );
    const d = await listDocumentsByFolder(currentFolderId ?? null, viewMode);
    const f = await listFolders(currentFolderId ?? null, viewMode);
    setDocs(d);
    setFolders(f);
    if (!d.length) setSel(null);
  }

  useEffect(() => {
    load();
    loadBreadcrumb();
    setSelectionMode(false);
    setSelectedItems([]);
    setFocusedRow(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folderId, viewMode]);

  // Auto-open details panel when doc is selected
  useEffect(() => {
    if (sel) {
      setDetailsPanelOpen(true);
    }
  }, [sel]);

  async function loadBreadcrumb() {
    if (currentFolderId === null) {
      setCrumbs([]);
      return;
    }
    console.log(
      "[LibraryPage] Loading breadcrumb for folder:",
      currentFolderId
    );
    const chain: Folder[] = [];
    let cur: number | null = currentFolderId;
    while (cur !== null) {
      const f = await getFolder(cur);
      console.log(
        "[LibraryPage] Breadcrumb folder:",
        f.name,
        "role:",
        f.my_role
      );
      chain.push(f);
      cur = (f.parent as unknown as number) ?? null;
    }
    chain.reverse();
    setCrumbs(chain);
  }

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
      // @ts-ignore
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

  async function refreshAfterFolderRename(renamedFolderId: number) {
    const renamed = await getFolder(renamedFolderId);
    const parentId = (renamed.parent as unknown as number) ?? null;

    const tasks: Promise<any>[] = [];

    if (currentFolderId === parentId) {
      tasks.push(listFolders(currentFolderId, viewMode).then(setFolders));
    }

    if (crumbs.some((c) => c.id === renamedFolderId)) {
      tasks.push(loadBreadcrumb());
    }

    await Promise.all(tasks);
  }

  const handleRowClick = (row: Row, e: React.MouseEvent) => {
    if (contextMenu) {
      setContextMenu(null);
      e.stopPropagation();
      return;
    }

    e.stopPropagation();

    if (selectionMode) {
      if (row.kind === "folder") toggleSelect("folder", row.folder.id);
      else toggleSelect("doc", row.doc.id);
      return;
    }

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
        navigate(`/library/f/${row.folder.id}`, {
          state: { viewMode },
        });
      } else {
        navigate(`/doc/${row.doc.id}`, {
          state: { folderId: currentFolderId ?? null, viewMode },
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
          navigate(`/library/f/${row.folder.id}`, {
            state: { viewMode },
          });
        } else {
          navigate(`/doc/${row.doc.id}`, {
            state: { folderId: currentFolderId ?? null, viewMode },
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

  const handleContextMenu = (row: Row, e: React.MouseEvent) => {
    if (selectionMode) return;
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

  // Clear selection/focus when clicking empty space (not on rows or interactive controls)
  const handleMainClick = (e: React.MouseEvent) => {
    const t = e.target as HTMLElement;
    // If we clicked inside a table row, do nothing
    if (t.closest("tr")) return;
    // If we clicked an interactive control, do nothing
    if (
      t.closest(
        "button, a, input, label, textarea, select, .btn, .form-control, nav"
      )
    )
      return;

    // Otherwise clear selection / focus
    setSel(null);
    setFocusedRow(null);
    setSelectionMode(false);
    setSelectedItems([]);
    setContextMenu(null);
    // Also close the right-hand details panel when unfocusing
    setDetailsPanelOpen(false);
  };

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

  const bulkDelete = async () => {
    if (!selectedItems.length) return;
    if (
      !confirm(
        `Delete ${selectedItems.length} item(s)? Folders will delete all contents.`
      )
    )
      return;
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

  const handleViewModeChange = (mode: ViewMode) => {
    console.log("[LibraryPage] Switching view mode to:", mode);
    setViewMode(mode);
    setSel(null);
    setFocusedRow(null);

    // CRITICAL FIX: Navigate to root AND replace history state
    // This ensures we're at the root of the new view
    navigate("/library", {
      state: { viewMode: mode },
      replace: true, // Replace current history entry
    });
  };

  const toggleDetailsPanel = () => {
    setDetailsPanelOpen(!detailsPanelOpen);
  };

  return (
    <div className="h-100 d-flex">
      {/* SIDEBAR */}
      <div
        className="border-end bg-light d-flex flex-column"
        style={{
          width: sidebarCollapsed ? 60 : 240,
          transition: "width 0.3s ease",
          position: "relative",
        }}
      >
        {/* Sidebar Header */}
        <div
          className="p-3 border-bottom bg-white d-flex align-items-center justify-content-between"
          style={{ height: 60 }}
        >
          {!sidebarCollapsed && <h6 className="mb-0 fw-semibold">Library</h6>}
          <button
            className="btn btn-sm btn-link text-secondary p-0"
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
            title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {sidebarCollapsed ? (
              <ChevronRight size={20} />
            ) : (
              <ChevronLeft size={20} />
            )}
          </button>
        </div>

        {/* Sidebar Navigation */}
        <nav className="flex-grow-1 p-2">
          <button
            className={`btn w-100 text-start d-flex align-items-center gap-2 mb-1 ${
              viewMode === "home"
                ? "btn-primary"
                : "btn-link text-secondary text-decoration-none"
            }`}
            onClick={() => handleViewModeChange("home")}
            style={{
              padding: sidebarCollapsed ? "10px" : "10px 12px",
              justifyContent: sidebarCollapsed ? "center" : "flex-start",
            }}
            title="Home"
          >
            <Home size={20} strokeWidth={2} />
            {!sidebarCollapsed && <span>Home</span>}
          </button>

          <button
            className={`btn w-100 text-start d-flex align-items-center gap-2 mb-1 ${
              viewMode === "shared-by-me"
                ? "btn-primary"
                : "btn-link text-secondary text-decoration-none"
            }`}
            onClick={() => handleViewModeChange("shared-by-me")}
            style={{
              padding: sidebarCollapsed ? "10px" : "10px 12px",
              justifyContent: sidebarCollapsed ? "center" : "flex-start",
            }}
            title="Shared by me"
            disabled
          >
            <Share2 size={20} strokeWidth={2} />
            {!sidebarCollapsed && <span>Shared by me</span>}
          </button>

          <button
            className={`btn w-100 text-start d-flex align-items-center gap-2 mb-1 ${
              viewMode === "shared-with-me"
                ? "btn-primary"
                : "btn-link text-secondary text-decoration-none"
            }`}
            onClick={() => handleViewModeChange("shared-with-me")}
            style={{
              padding: sidebarCollapsed ? "10px" : "10px 12px",
              justifyContent: sidebarCollapsed ? "center" : "flex-start",
            }}
            title="Shared with me"
          >
            <Users size={20} strokeWidth={2} />
            {!sidebarCollapsed && <span>Shared with me</span>}
          </button>
        </nav>

        {/* Sidebar Footer */}
        {!sidebarCollapsed && (
          <div className="p-3 border-top bg-white">
            <small className="text-muted">
              {docs.length} document{docs.length !== 1 ? "s" : ""}
              <br />
              {folders.length} folder{folders.length !== 1 ? "s" : ""}
            </small>
          </div>
        )}
      </div>

      {/* MAIN CONTENT */}
      <div
        className="flex-grow-1 p-3"
        style={{ minWidth: 600 }}
        onClick={handleMainClick}
      >
        {/* Breadcrumbs + actions */}
        <div className="d-flex align-items-center justify-content-between mb-3">
          {/* Breadcrumbs */}
          <nav aria-label="breadcrumb">
            <ol
              className="breadcrumb mb-0 d-flex align-items-center"
              style={{ fontSize: "0.9375rem" }}
            >
              {viewMode === "home" ? (
                // HOME VIEW BREADCRUMB
                <>
                  <li className="breadcrumb-item">
                    <button
                      className="btn btn-link text-decoration-none p-0 d-flex align-items-center"
                      onClick={() => handleViewModeChange("home")}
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
                              navigate(`/library/f/${f.id}`, {
                                state: { viewMode },
                              });
                            }}
                            style={{ color: "#0d6efd" }}
                          >
                            {f.name}
                          </button>
                        )}
                      </li>
                    );
                  })}
                </>
              ) : (
                // SHARED WITH ME VIEW BREADCRUMB
                <>
                  <li className="breadcrumb-item">
                    <button
                      className="btn btn-link text-decoration-none p-0 d-flex align-items-center"
                      onClick={() => handleViewModeChange("shared-with-me")}
                      style={{
                        color: currentFolderId === null ? "#212529" : "#0d6efd",
                        fontWeight: currentFolderId === null ? 600 : 400,
                      }}
                    >
                      <Users size={16} className="me-1" strokeWidth={2} />
                      Shared with me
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
                              navigate(`/library/f/${f.id}`, {
                                state: { viewMode },
                              });
                            }}
                            style={{ color: "#0d6efd" }}
                          >
                            {f.name}
                          </button>
                        )}
                      </li>
                    );
                  })}
                </>
              )}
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
                multiple
                accept="application/pdf,.pdf"
                // @ts-ignore - webkitdirectory is not in TypeScript types but works in browsers
                webkitdirectory=""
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

            <div
              style={{
                width: 1,
                height: 20,
                backgroundColor: "#dee2e6",
                margin: "0 6px",
              }}
            />

            <button
              className="btn btn-sm btn-outline-secondary d-flex align-items-center gap-1"
              onClick={toggleDetailsPanel}
              title={detailsPanelOpen ? "Hide details" : "Show details"}
              style={{
                height: 32,
                padding: "0 12px",
                borderRadius: 6,
                fontSize: "0.875rem",
              }}
            >
              {detailsPanelOpen ? (
                <PanelRightClose size={15} strokeWidth={2} />
              ) : (
                <PanelRightOpen size={15} strokeWidth={2} />
              )}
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
        >
          <table className="table table-hover align-middle">
            <thead className="table-light position-sticky top-0">
              <tr>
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
            <tbody>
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
                    <td className="text-truncate">
                      <div className="d-flex align-items-center gap-2">
                        <span>{r.folder.name}</span>

                        {/* Show share badge if owner and folder is shared */}
                        {r.folder.is_shared &&
                          r.folder.my_role === "owner" &&
                          (r.folder.share_count ?? 0) > 0 && (
                            <span
                              className="badge bg-light text-dark border"
                              style={{ fontSize: "0.7rem" }}
                            >
                              👥 {r.folder.share_count}
                            </span>
                          )}

                        {/* Show role badge if not owner */}
                        {getRoleBadge(r.folder.my_role)}
                      </div>
                    </td>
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
                            navigate(`/library/f/${r.folder.id}`, {
                              state: { viewMode },
                            });
                          }}
                          onRename={() => onRenameFolder(r.folder)}
                          onDelete={() => onDeleteFolder(r.folder)}
                          onMove={() => setMoveFolderTarget(r.folder)}
                          onShare={() => {
                            setShareTarget({
                              kind: "folder",
                              id: r.folder.id,
                              name: r.folder.name,
                            });
                            setContextMenu(null);
                          }}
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
                      <div className="d-flex align-items-center gap-2">
                        <span>{r.doc.title}</span>

                        {/* Show direct share badge if owner */}
                        {r.doc.is_shared &&
                          r.doc.my_role === "owner" &&
                          (r.doc.share_count ?? 0) > 0 && (
                            <span
                              className="badge bg-light text-dark border"
                              style={{ fontSize: "0.7rem" }}
                            >
                              👥 {r.doc.share_count}
                            </span>
                          )}
                        {/* Show role badge if not owner */}
                        {getRoleBadge(r.doc.my_role)}
                      </div>
                    </td>
                    <td>{r.doc.mime?.split("/")[1]?.toUpperCase() || "PDF"}</td>
                    <td>{humanSize(r.doc.size_bytes)}</td>
                    <td>{new Date(r.doc.created_at).toLocaleString()}</td>
                    <td className="text-end">
                      {!selectionMode && (
                        <RowMenu
                          kind="doc"
                          docTo={`/doc/${r.doc.id}`}
                          docState={{
                            folderId: currentFolderId ?? null,
                            viewMode,
                          }}
                          onRename={() => onRenameDoc(r.doc)}
                          onDelete={() => removeDoc(r.doc.id)}
                          onMove={() => setMoveDoc(r.doc)}
                          onShare={() => {
                            setShareTarget({
                              kind: "document",
                              id: r.doc.id,
                              name: r.doc.title,
                            });
                            setContextMenu(null);
                          }}
                        />
                      )}
                    </td>
                  </tr>
                )
              )}

              {!rows.length && (
                <tr>
                  <td colSpan={6} className="text-muted py-5 text-center">
                    {viewMode === "home"
                      ? "Empty"
                      : viewMode === "shared-by-me"
                      ? "No shared documents yet"
                      : "No documents shared with you"}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* RIGHT: details panel (toggleable) */}
      <div
        className="border-start"
        style={{
          width: detailsPanelOpen ? 360 : 0,
          minWidth: detailsPanelOpen ? 360 : 0,
          transition: "width 0.3s ease, min-width 0.3s ease",
          overflow: "hidden",
        }}
      >
        <div className="p-3" style={{ width: 360 }}>
          {sel ? (
            <>
              <h5 className="mb-3">{sel.title}</h5>
              <div className="small text-muted mb-3">
                {sel.mime} • {humanSize(sel.size_bytes)} <br />
                Added {new Date(sel.created_at).toLocaleString()}
              </div>

              <div className="vstack gap-2 mb-3">
                <Link
                  className="btn btn-primary"
                  to={`/doc/${sel.id}`}
                  state={{ folderId: currentFolderId ?? null, viewMode }}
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
                <iframe
                  title="preview"
                  src={sel.file}
                  className="w-100 h-100"
                />
              </div>
            </>
          ) : (
            <div className="text-muted">Select a document to see details</div>
          )}
        </div>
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
              navigate(`/library/f/${contextMenu.row.folder.id}`, {
                state: { viewMode },
              });
            } else {
              navigate(`/doc/${contextMenu.row.doc.id}`, {
                state: { folderId: currentFolderId ?? null, viewMode },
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
          onShare={() => {
            if (contextMenu.row.kind === "folder") {
              setShareTarget({
                kind: "folder",
                id: contextMenu.row.folder.id,
                name: contextMenu.row.folder.name,
              });
            } else {
              setShareTarget({
                kind: "document",
                id: contextMenu.row.doc.id,
                name: contextMenu.row.doc.title,
              });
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
          const parentId =
            (moveFolderTarget.parent as unknown as number) ?? null;
          const same = parentId === (destId ?? null);
          if (same) {
            setMoveFolderTarget(null);
            return;
          }
          if (destId === moveFolderTarget.id) {
            alert("You can't move a folder into itself.");
            setMoveFolderTarget(null);
            return;
          }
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
          if (destId !== null && selectedFolderIds.includes(destId)) {
            alert("You can't move items into one of the selected folders.");
            return;
          }

          const docMoves = selectedDocIds.map((id) =>
            moveDocument(id, destId ?? null)
          );
          const folderMoves = selectedFolderIds.map((id) =>
            moveFolder(id, destId ?? null)
          );

          await Promise.all([...docMoves, ...folderMoves]);
          setMoveBulk(false);
          clearSelection();
          await load();
        }}
      />
      <ShareModal
        isOpen={!!shareTarget}
        kind={shareTarget?.kind === "folder" ? "folder" : "document"}
        targetId={shareTarget?.id ?? 0}
        targetName={shareTarget?.name ?? ""}
        onClose={() => setShareTarget(null)}
      />
    </div>
  );
}
