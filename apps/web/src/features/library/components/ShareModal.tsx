import { useState, useEffect, useMemo } from "react";
import { X, UserPlus, Search, Globe, Users } from "lucide-react";
import {
  listFolderShares,
  listDocumentShares,
  createFolderShare,
  createDocumentShare,
  updateShare,
  deleteShare,
  searchUsers,
  getFolder,
  getDocument,
} from "../../../lib/api";

type Role = "viewer" | "commenter";

type ShareModalProps = {
  kind: "folder" | "document";
  targetId: number;
  targetName: string;
  isOpen: boolean;
  onClose: () => void;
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

type OwnerInfo = {
  username: string;
  email?: string;
};

export default function ShareModal({
  kind,
  targetId,
  targetName,
  isOpen,
  onClose,
  onSharesChange,
}: ShareModalProps) {
  const [loading, setLoading] = useState(false);
  const [shares, setShares] = useState<ShareRow[]>([]);
  const [owner, setOwner] = useState<OwnerInfo | null>(null);
  const [q, setQ] = useState("");
  const [suggestions, setSuggestions] = useState<Person[]>([]);
  const [selected, setSelected] = useState<Person | null>(null);
  const [role, setRole] = useState<Role>("viewer");
  const [error, setError] = useState<string | null>(null);
  const [showSuggestions, setShowSuggestions] = useState(false);

  const title = useMemo(() => `Share "${targetName}"`, [targetName]);

  // Load owner and shares
  useEffect(() => {
    if (!isOpen) return;

    (async () => {
      setLoading(true);
      setError(null);
      try {
        // Fetch owner info
        const item =
          kind === "folder"
            ? await getFolder(targetId)
            : await getDocument(targetId);

        setOwner({
          username: item.owner || "Unknown",
          email: undefined, // API doesn't return owner email directly
        });

        // Fetch shares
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
        setError(e?.response?.data?.detail || "Failed to load information");
      } finally {
        setLoading(false);
      }
    })();
  }, [isOpen, kind, targetId]);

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
        // Filter out people who already have access
        const existingUserIds = new Set(shares.map((s) => s.user.id));
        const filtered = results.filter((u) => !existingUserIds.has(u.id));
        setSuggestions(filtered);
      } catch {
        setSuggestions([]);
      }
    }, 300);
    return () => clearTimeout(t);
  }, [q, isOpen, shares]);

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
      setShowSuggestions(false);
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
      onSharesChange?.();
    } catch {
      setError("Failed to update role");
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
      onSharesChange?.();
    } catch {
      setError("Failed to remove share");
    } finally {
      setLoading(false);
    }
  };

  const getDisplayName = (person: Person | OwnerInfo) => {
    if ("first_name" in person && "last_name" in person) {
      const name = [person.first_name, person.last_name]
        .filter(Boolean)
        .join(" ");
      if (name) return name;
    }
    return person.username;
  };

  const getInitials = (name: string) => {
    return name
      .split(" ")
      .map((n) => n[0])
      .join("")
      .toUpperCase()
      .slice(0, 2);
  };

  if (!isOpen) return null;

  return (
    <div
      className="modal d-block"
      style={{ backgroundColor: "rgba(0,0,0,0.5)" }}
      onClick={onClose}
    >
      <div
        className="modal-dialog modal-dialog-centered"
        style={{ maxWidth: 600 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-content border-0 shadow-lg">
          {/* Header */}
          <div className="modal-header border-0 pb-2">
            <div>
              <h5 className="modal-title mb-1">{title}</h5>
              <p className="text-muted small mb-0">
                Manage who has access to this {kind}
              </p>
            </div>
            <button
              type="button"
              className="btn-close"
              onClick={onClose}
              disabled={loading}
            />
          </div>

          {/* Body */}
          <div className="modal-body pt-2">
            {error && (
              <div
                className="alert alert-danger alert-dismissible fade show"
                role="alert"
              >
                {error}
                <button
                  type="button"
                  className="btn-close"
                  onClick={() => setError(null)}
                />
              </div>
            )}

            {/* Add people section */}
            <div className="mb-4">
              <div className="position-relative">
                <div className="input-group">
                  <span className="input-group-text bg-white border-end-0">
                    <Search size={18} className="text-muted" />
                  </span>
                  <input
                    type="text"
                    className="form-control border-start-0 ps-0"
                    placeholder="Add people by name or email"
                    value={q}
                    onChange={(e) => {
                      setQ(e.target.value);
                      setShowSuggestions(true);
                    }}
                    onFocus={() => setShowSuggestions(true)}
                    disabled={loading}
                  />
                  {selected && (
                    <select
                      className="form-select"
                      style={{ maxWidth: 140 }}
                      value={role}
                      onChange={(e) => setRole(e.target.value as Role)}
                      disabled={loading}
                    >
                      <option value="viewer">Viewer</option>
                      <option value="commenter">Commenter</option>
                    </select>
                  )}
                  {selected && (
                    <button
                      className="btn btn-primary"
                      onClick={addShare}
                      disabled={loading}
                    >
                      <UserPlus size={18} />
                    </button>
                  )}
                </div>

                {/* Suggestions dropdown */}
                {showSuggestions && suggestions.length > 0 && (
                  <div
                    className="position-absolute w-100 bg-white border rounded-3 shadow-sm mt-1"
                    style={{ zIndex: 1050, maxHeight: 240, overflowY: "auto" }}
                  >
                    {suggestions.map((person) => (
                      <button
                        key={person.id}
                        className="dropdown-item d-flex align-items-center gap-2 py-2 px-3"
                        onClick={() => {
                          setSelected(person);
                          setQ(getDisplayName(person));
                          setShowSuggestions(false);
                        }}
                      >
                        <div
                          className="rounded-circle bg-primary text-white d-flex align-items-center justify-content-center"
                          style={{ width: 32, height: 32, fontSize: "0.75rem" }}
                        >
                          {getInitials(getDisplayName(person))}
                        </div>
                        <div className="flex-grow-1 text-start">
                          <div className="fw-medium">
                            {getDisplayName(person)}
                          </div>
                          {person.email && (
                            <div className="small text-muted">
                              {person.email}
                            </div>
                          )}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* People with access */}
            <div>
              <h6 className="text-muted text-uppercase small fw-semibold mb-3 d-flex align-items-center gap-2">
                <Users size={16} />
                People with access
              </h6>

              {/* Owner */}
              {owner && (
                <div className="d-flex align-items-center gap-3 py-3 border-bottom">
                  <div
                    className="rounded-circle bg-success text-white d-flex align-items-center justify-content-center flex-shrink-0"
                    style={{ width: 40, height: 40, fontSize: "0.875rem" }}
                  >
                    {getInitials(owner.username)}
                  </div>
                  <div className="flex-grow-1 min-width-0">
                    <div className="fw-medium">{owner.username} (you)</div>
                    {owner.email && (
                      <div className="small text-muted">{owner.email}</div>
                    )}
                  </div>
                  <span className="badge bg-success-subtle text-success px-3 py-2">
                    Owner
                  </span>
                </div>
              )}

              {/* Shared users */}
              {shares.length > 0 ? (
                <div className="mt-2">
                  {shares.map((share) => (
                    <div
                      key={share.id}
                      className="d-flex align-items-center gap-3 py-3 border-bottom"
                    >
                      <div
                        className="rounded-circle bg-primary text-white d-flex align-items-center justify-content-center flex-shrink-0"
                        style={{ width: 40, height: 40, fontSize: "0.875rem" }}
                      >
                        {getInitials(getDisplayName(share.user))}
                      </div>
                      <div className="flex-grow-1 min-width-0">
                        <div className="fw-medium">
                          {getDisplayName(share.user)}
                        </div>
                        {share.user.email && (
                          <div className="small text-muted">
                            {share.user.email}
                          </div>
                        )}
                      </div>
                      <select
                        className="form-select form-select-sm"
                        style={{ width: "auto", minWidth: 120 }}
                        value={share.role}
                        onChange={(e) =>
                          changeRole(share, e.target.value as Role)
                        }
                        disabled={loading}
                      >
                        <option value="viewer">Viewer</option>
                        <option value="commenter">Commenter</option>
                      </select>
                      <button
                        className="btn btn-sm btn-outline-danger"
                        onClick={() => removeShare(share)}
                        disabled={loading}
                        title="Remove access"
                      >
                        <X size={16} />
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-center text-muted py-4">
                  <Globe size={32} className="mb-2 opacity-50" />
                  <p className="mb-0">No one else has access yet</p>
                </div>
              )}
            </div>
          </div>

          {/* Footer */}
          <div className="modal-footer border-0 pt-2">
            <button
              type="button"
              className="btn btn-primary px-4"
              onClick={onClose}
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
