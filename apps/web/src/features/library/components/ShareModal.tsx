import { useEffect, useMemo, useState } from "react";
import { X, UserPlus, Trash2 } from "lucide-react";
import {
  listFolderShares,
  listDocumentShares,
  createFolderShare,
  createDocumentShare,
  updateShare,
  deleteShare,
  api,
} from "../../../lib/api";

type Role = "viewer" | "commenter" | "editor";

type ShareModalProps = {
  kind: "folder" | "document";
  targetId: number;
  targetName: string;
  isOpen: boolean;
  onClose: () => void;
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
}: ShareModalProps) {
  const [loading, setLoading] = useState(false);
  const [shares, setShares] = useState<ShareRow[]>([]);
  const [q, setQ] = useState("");
  const [suggestions, setSuggestions] = useState<Person[]>([]);
  const [selected, setSelected] = useState<Person | null>(null);
  const [role, setRole] = useState<Role>("viewer");
  const [error, setError] = useState<string | null>(null);

  const title = useMemo(
    () => `Share ${kind === "folder" ? "Folder" : "Document"}`,
    [kind]
  );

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
        // normalize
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

  // simple search debounce
  useEffect(() => {
    if (!isOpen) return;
    const t = setTimeout(async () => {
      const term = q.trim();
      if (!term) {
        setSuggestions([]);
        return;
      }
      try {
        const r = await api.get(`/accounts/users/search/`, {
          params: { q: term },
        });
        setSuggestions(r.data);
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
    setLoading(true);
    try {
      await deleteShare(kind, row.id);
      setShares((prev) => prev.filter((s) => s.id !== row.id));
    } catch {
      /* ignore */
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="position-fixed top-0 start-0 w-100 h-100 d-flex align-items-center justify-content-center"
      style={{ backgroundColor: "rgba(0,0,0,0.4)", zIndex: 1050 }}
      onClick={onClose}
    >
      <div
        className="bg-white rounded shadow p-3"
        style={{ width: 560, maxWidth: "95vw" }}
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
          className="table-responsive mb-2"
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
                    >
                      <Trash2 size={16} />
                    </button>
                  </td>
                </tr>
              ))}
              {shares.length === 0 && (
                <tr>
                  <td colSpan={3} className="text-muted small">
                    No one else has access.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="d-flex justify-content-end">
          <button className="btn btn-secondary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
