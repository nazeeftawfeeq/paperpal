import { useState, useEffect, useMemo } from "react";
import {
  X,
  UserPlus,
  Trash2,
  ChevronDown,
  ChevronRight,
  Folder as FolderIcon,
  FileText,
} from "lucide-react";
import { api } from "../../../lib/api";
import {
  listFolderShares,
  listDocumentShares,
  createFolderShare,
  createDocumentShare,
  updateShare,
  deleteShare,
  searchUsers,
} from "../../../lib/api";

type Role = "viewer" | "commenter" | "editor";

type ShareModalProps = {
  kind: "folder" | "document";
  targetId: number;
  targetName: string;
  isOpen: boolean;
  onClose: () => void;
  // NEW: Optional parent folder info for documents
  parentFolderId?: number | null;
  parentFolderName?: string | null;
};

type Person = {
  id: number;
  username: string;
  email?: string;
  first_name?: string;
  last_name?: string;
};

type ShareRow = {
  id: number;
  user: Person;
  role: Role;
  can_reshare: boolean;
};

type NestedFolder = {
  id: number;
  name: string;
  path: string;
  is_shared: boolean;
  share_count: number;
};

type NestedDocument = {
  id: number;
  title: string;
  folder_path?: string;
  is_shared: boolean;
  share_count: number;
};

export default function ShareModal({
  kind,
  targetId,
  targetName,
  isOpen,
  onClose,
  parentFolderId,
  parentFolderName,
}: ShareModalProps) {
  const [loading, setLoading] = useState(false);
  const [shares, setShares] = useState<ShareRow[]>([]);
  const [q, setQ] = useState("");
  const [suggestions, setSuggestions] = useState<Person[]>([]);
  const [selected, setSelected] = useState<Person | null>(null);
  const [role, setRole] = useState<Role>("viewer");
  const [error, setError] = useState<string | null>(null);

  // State for nested items
  const [showNested, setShowNested] = useState(false);
  const [nestedFolders, setNestedFolders] = useState<NestedFolder[]>([]);
  const [nestedDocuments, setNestedDocuments] = useState<NestedDocument[]>([]);
  const [loadingNested, setLoadingNested] = useState(false);

  // NEW: State for parent folder share info
  const [parentFolderShareCount, setParentFolderShareCount] = useState(0);

  const title = useMemo(
    () => `Share ${kind === "folder" ? "Folder" : "Document"}`,
    [kind]
  );

  // Load shares
  useEffect(() => {
    if (!isOpen) return;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const data =
          kind === "folder"
            ? await listFolderShares(targetId)
            : await listDocumentShares(targetId);

        setShares(
          (data as any[]).map((s: any) => ({
            id: s.id,
            user: s.user,
            role: s.role,
            can_reshare: s.can_reshare,
          }))
        );
      } catch (e: any) {
        setError(e?.response?.data?.detail || "Failed to load shares");
      } finally {
        setLoading(false);
      }
    })();
  }, [isOpen, kind, targetId]);

  // NEW: Load parent folder share info for documents
  useEffect(() => {
    if (!isOpen || kind !== "document" || !parentFolderId) {
      setParentFolderShareCount(0);
      return;
    }

    (async () => {
      try {
        const folderShares = await listFolderShares(parentFolderId);
        setParentFolderShareCount(folderShares.length);
      } catch (e) {
        console.error("Failed to load parent folder shares:", e);
      }
    })();
  }, [isOpen, kind, parentFolderId]);

  // CRITICAL FIX: Auto-load nested items when modal opens for folders
  useEffect(() => {
    if (!isOpen || kind !== "folder") {
      // Reset state when modal closes
      setShowNested(false);
      setNestedFolders([]);
      setNestedDocuments([]);
      return;
    }

    // Auto-load nested items on first open
    setShowNested(true);
  }, [isOpen, kind]);

  // Load nested items when expanding OR on initial open
  useEffect(() => {
    if (!isOpen || kind !== "folder" || !showNested) return;

    (async () => {
      setLoadingNested(true);
      try {
        const response = await api.get(
          `/library/folder-shares/folder/${targetId}/nested-shares/`
        );

        setNestedFolders(response.data.folders || []);
        setNestedDocuments(response.data.documents || []);
      } catch (e) {
        console.error("Failed to load nested items:", e);
      } finally {
        setLoadingNested(false);
      }
    })();
  }, [isOpen, kind, targetId, showNested]);

  // Search users (debounced)
  useEffect(() => {
    if (!isOpen) return;
    const t = setTimeout(async () => {
      const term = q.trim();
      if (!term) {
        setSuggestions([]);
        return;
      }
      try {
        const results = await searchUsers(term);
        setSuggestions(results);
      } catch {
        /* ignore */
      }
    }, 200);
    return () => clearTimeout(t);
  }, [q, isOpen]);

  const addShare = async () => {
    if (!selected) return;
    setLoading(true);
    setError(null);
    try {
      const payload =
        kind === "folder"
          ? await createFolderShare({
              folder: targetId,
              user_id: selected.id,
              role,
            })
          : await createDocumentShare({
              document: targetId,
              user_id: selected.id,
              role,
            });

      setShares((prev) => {
        const idx = prev.findIndex((s) => s.user.id === payload.user.id);
        const row: ShareRow = {
          id: payload.id,
          user: payload.user,
          role: payload.role,
          can_reshare: !!payload.can_reshare,
        };
        if (idx >= 0) {
          const cp = [...prev];
          cp[idx] = row;
          return cp;
        }
        return [...prev, row];
      });

      setQ("");
      setSelected(null);
      setRole("viewer");

      // Refresh nested items after adding a share
      if (kind === "folder" && showNested) {
        setShowNested(false);
        setTimeout(() => setShowNested(true), 100);
      }
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Failed to add share");
    } finally {
      setLoading(false);
    }
  };

  const changeRole = async (row: ShareRow, newRole: Role) => {
    setLoading(true);
    try {
      await updateShare(kind, row.id, { role: newRole });
      setShares((prev) =>
        prev.map((s) => (s.id === row.id ? { ...s, role: newRole } : s))
      );
    } catch {
      /* ignore */
    } finally {
      setLoading(false);
    }
  };

  const removeShare = async (row: ShareRow) => {
    if (!confirm(`Remove ${row.user.username}'s access?`)) return;

    setLoading(true);
    try {
      await deleteShare(kind, row.id);
      setShares((prev) => prev.filter((s) => s.id !== row.id));

      // Refresh nested items after removing a share
      if (kind === "folder" && showNested) {
        setShowNested(false);
        setTimeout(() => setShowNested(true), 100);
      }
    } catch {
      /* ignore */
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen) return null;

  const totalNestedItems = nestedFolders.length + nestedDocuments.length;
  const showParentFolderInfo =
    kind === "document" && parentFolderId && parentFolderShareCount > 0;

  return (
    <div
      className="position-fixed top-0 start-0 w-100 h-100 d-flex align-items-center justify-content-center"
      style={{ backgroundColor: "rgba(0,0,0,0.4)", zIndex: 1050 }}
      onClick={onClose}
    >
      <div
        className="bg-white rounded shadow p-3"
        style={{
          width: 600,
          maxWidth: "95vw",
          maxHeight: "90vh",
          overflow: "auto",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="d-flex align-items-center justify-content-between mb-2">
          <h5 className="mb-0">{title}</h5>
          <button
            className="btn btn-sm btn-link text-secondary"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>

        <div className="mb-2 text-muted small">
          Target: <strong>{targetName}</strong>
        </div>

        {/* NEW: Info banner for documents in shared folders */}
        {showParentFolderInfo && (
          <div className="alert alert-info py-2 d-flex align-items-start gap-2 mb-3">
            <div style={{ paddingTop: 2 }}>
              <FolderIcon size={16} />
            </div>
            <div className="flex-grow-1 small">
              <strong>This document is in a shared folder</strong>
              <div className="mt-1">
                {parentFolderName} is shared with {parentFolderShareCount}{" "}
                {parentFolderShareCount === 1 ? "person" : "people"}. People
                with folder access can already view this document.
              </div>
            </div>
          </div>
        )}

        {error && <div className="alert alert-danger py-2">{error}</div>}

        {/* Add people */}
        <div className="d-flex gap-2 align-items-stretch mb-3">
          <div className="flex-grow-1 position-relative">
            <input
              className="form-control"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setSelected(null);
              }}
              placeholder="Search username, email, or name…"
            />
            {q && suggestions.length > 0 && !selected && (
              <div
                className="position-absolute start-0 end-0 bg-white border rounded mt-1 shadow-sm"
                style={{ maxHeight: 220, overflow: "auto", zIndex: 1060 }}
              >
                {suggestions.map((person) => (
                  <button
                    key={person.id}
                    className="dropdown-item text-start"
                    onClick={() => {
                      setSelected(person);
                      setQ(`${person.username} (${person.email || ""})`);
                    }}
                  >
                    @{person.username}{" "}
                    {person.first_name || person.last_name
                      ? `· ${person.first_name || ""} ${person.last_name || ""}`
                      : ""}{" "}
                    {person.email ? `· ${person.email}` : ""}
                  </button>
                ))}
              </div>
            )}
          </div>

          <select
            className="form-select"
            style={{ maxWidth: 160 }}
            value={role}
            onChange={(e) => setRole(e.target.value as Role)}
          >
            <option value="viewer">Viewer</option>
            <option value="commenter">Commenter</option>
            <option value="editor">Editor</option>
          </select>

          <button
            className="btn btn-primary d-flex align-items-center gap-1"
            disabled={!selected || loading}
            onClick={addShare}
          >
            <UserPlus size={16} /> Add
          </button>
        </div>

        {/* Current access */}
        <div
          className="table-responsive mb-3"
          style={{ maxHeight: 300, overflow: "auto" }}
        >
          <table className="table align-middle mb-0">
            <thead>
              <tr className="text-muted small">
                <th>User</th>
                <th style={{ width: 180 }}>Role</th>
                <th style={{ width: 50 }}></th>
              </tr>
            </thead>
            <tbody>
              {shares.map((row) => (
                <tr key={row.id}>
                  <td>
                    <div className="d-flex flex-column">
                      <div>
                        <strong>@{row.user.username}</strong>
                      </div>
                      <div className="text-muted small">{row.user.email}</div>
                    </div>
                  </td>
                  <td>
                    <select
                      className="form-select form-select-sm"
                      value={row.role}
                      onChange={(e) => changeRole(row, e.target.value as Role)}
                      disabled={loading}
                    >
                      <option value="viewer">Viewer</option>
                      <option value="commenter">Commenter</option>
                      <option value="editor">Editor</option>
                    </select>
                  </td>
                  <td className="text-end">
                    <button
                      className="btn btn-sm btn-outline-danger"
                      onClick={() => removeShare(row)}
                      title="Remove"
                      disabled={loading}
                    >
                      <Trash2 size={16} />
                    </button>
                  </td>
                </tr>
              ))}
              {shares.length === 0 && (
                <tr>
                  <td colSpan={3} className="text-muted small">
                    No one else has direct access to this {kind}.
                    {showParentFolderInfo &&
                      " (But they may have access via the parent folder)"}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Show nested items for folders */}
        {kind === "folder" && (
          <div className="border-top pt-3">
            <button
              className="btn btn-sm btn-outline-secondary w-100 d-flex align-items-center justify-content-between"
              onClick={() => setShowNested(!showNested)}
            >
              <span className="d-flex align-items-center">
                {showNested ? (
                  <ChevronDown size={16} />
                ) : (
                  <ChevronRight size={16} />
                )}
                <span className="ms-2">
                  Contents that will be shared ({totalNestedItems} items)
                </span>
              </span>
            </button>

            {showNested && (
              <div
                className="mt-2 p-2 bg-light rounded"
                style={{ maxHeight: 300, overflow: "auto" }}
              >
                {loadingNested && (
                  <div className="text-center py-3">
                    <div
                      className="spinner-border spinner-border-sm"
                      role="status"
                    >
                      <span className="visually-hidden">Loading...</span>
                    </div>
                  </div>
                )}

                {!loadingNested && totalNestedItems === 0 && (
                  <div className="text-muted small text-center py-3">
                    This folder is empty
                  </div>
                )}

                {!loadingNested && nestedFolders.length > 0 && (
                  <div className="mb-2">
                    <div className="small fw-bold text-muted mb-1">
                      Folders ({nestedFolders.length})
                    </div>
                    {nestedFolders.map((folder) => (
                      <div
                        key={folder.id}
                        className="d-flex align-items-center gap-2 py-1 px-2 small"
                      >
                        <FolderIcon size={14} className="text-primary" />
                        <span className="flex-grow-1">{folder.path}</span>
                        {folder.is_shared && folder.share_count > 0 && (
                          <span
                            className="badge bg-info"
                            style={{ fontSize: "0.65rem" }}
                          >
                            +{folder.share_count} direct
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {!loadingNested && nestedDocuments.length > 0 && (
                  <div>
                    <div className="small fw-bold text-muted mb-1">
                      Documents ({nestedDocuments.length})
                    </div>
                    {nestedDocuments.map((doc) => (
                      <div
                        key={doc.id}
                        className="d-flex align-items-center gap-2 py-1 px-2 small"
                      >
                        <FileText size={14} className="text-danger" />
                        <span className="flex-grow-1">
                          {doc.folder_path ? `${doc.folder_path}/` : ""}
                          {doc.title}
                        </span>
                        {doc.is_shared && doc.share_count > 0 && (
                          <span
                            className="badge bg-info"
                            style={{ fontSize: "0.65rem" }}
                          >
                            +{doc.share_count} direct
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                <div className="mt-2 pt-2 border-top">
                  <div className="small text-muted">
                    <strong>Note:</strong> When you share this folder, all{" "}
                    {shares.length} user(s) will automatically get access to
                    these {totalNestedItems} item(s) with the same permissions.
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        <div className="d-flex justify-content-end mt-3">
          <button className="btn btn-secondary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
