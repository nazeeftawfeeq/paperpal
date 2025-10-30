import { useState, useEffect, useMemo } from "react";
import { X, UserPlus, Trash2, Folder as FolderIcon } from "lucide-react";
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
  // Optional parent folder info for documents
  parentFolderId?: number | null;
  parentFolderName?: string | null;
  // Callback when shares are modified (added, updated, or removed)
  onSharesChange?: () => void;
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

export default function ShareModal({
  kind,
  targetId,
  targetName,
  isOpen,
  onClose,
  parentFolderId,
  parentFolderName,
  onSharesChange,
}: ShareModalProps) {
  const [loading, setLoading] = useState(false);
  const [shares, setShares] = useState<ShareRow[]>([]);
  const [q, setQ] = useState("");
  const [suggestions, setSuggestions] = useState<Person[]>([]);
  const [selected, setSelected] = useState<Person | null>(null);
  const [role, setRole] = useState<Role>("viewer");
  const [error, setError] = useState<string | null>(null);

  // NEW: State for parent folder share info
  const [parentFolderShareCount, setParentFolderShareCount] = useState(0);

  const title = useMemo(
    () => `Share ${kind === "folder" ? "Folder" : "Document"}`,
    [kind]
  );

  // Load shares (only for this specific item, not children)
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

  // Load parent folder share info for documents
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

      // Notify parent component to refresh
      onSharesChange?.();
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

      // Notify parent component to refresh
      onSharesChange?.();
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

      // Notify parent component to refresh
      onSharesChange?.();
    } catch {
      /* ignore */
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen) return null;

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

        {/* Info banner for documents in shared folders */}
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

        {/* Shares table */}
        <div
          className="table-responsive mb-3"
          style={{ maxHeight: 500, overflow: "auto" }}
        >
          <table className="table align-middle mb-0">
            <thead className="table-light position-sticky top-0">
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
                    No one else has access to this {kind}.
                    {showParentFolderInfo &&
                      " (But they may have access via the parent folder)"}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="d-flex justify-content-end mt-3">
          <button className="btn btn-secondary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
