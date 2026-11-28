import { useState, useEffect, useMemo } from "react";
import axios from "axios";
import { X, UserPlus, Search, Users } from "lucide-react";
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
import { useUser } from "../../../contexts/useUser";
import { useMobile } from "../../../hooks/useMobile";

type Role = "viewer" | "commenter";

type ShareModalProps = {
  kind: "folder" | "document";
  targetId: number;
  targetName: string;
  isOpen: boolean;
  onClose: () => void;
  onSharesChange?: () => void;
  readOnly?: boolean; // If true, hide search/add/modify controls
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
  readOnly = false,
}: ShareModalProps) {
  const { currentUser } = useUser();
  const { isMobile } = useMobile();
  const [loading, setLoading] = useState(false);
  const [shares, setShares] = useState<ShareRow[]>([]);
  const [owner, setOwner] = useState<OwnerInfo | null>(null);
  const [q, setQ] = useState("");
  const [suggestions, setSuggestions] = useState<Person[]>([]);
  const [selected, setSelected] = useState<Person | null>(null);
  const [role, setRole] = useState<Role>("viewer");
  const [error, setError] = useState<string | null>(null);
  const [showSuggestions, setShowSuggestions] = useState(false);

  const title = useMemo(
    () => `Share "${targetName}"`,
    [targetName]
  );

  // Handle ESC key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };

    if (isOpen) {
      document.addEventListener('keydown', handleKeyDown);
    }

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  // Load owner and shares
  useEffect(() => {
    if (!isOpen) return;

    (async () => {
      setLoading(true);
      setError(null);
      try {
        const item = kind === "folder"
          ? await getFolder(targetId)
          : await getDocument(targetId);

        setOwner({
          username: item.owner || "Unknown",
          email: undefined,
        });

        const data =
          kind === "folder"
            ? await listFolderShares(targetId)
            : await listDocumentShares(targetId);

        setShares(
          data.map((s) => ({
            id: s.id,
            user: s.user,
            role: s.role,
            can_reshare: s.can_reshare,
          }))
        );
      } catch (e: unknown) {
        const detail = axios.isAxiosError<{ detail?: string }>(e)
          ? e.response?.data?.detail
          : undefined;
        setError(detail || "Failed to load information");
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
        const existingUserIds = new Set(shares.map(s => s.user.id));
        const filtered = results.filter(u => !existingUserIds.has(u.id));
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
    } catch (e: unknown) {
      const detail = axios.isAxiosError<{ detail?: string }>(e)
        ? e.response?.data?.detail
        : undefined;
      setError(detail || "Failed to add share");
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
    if ('first_name' in person && 'last_name' in person) {
      const name = [person.first_name, person.last_name].filter(Boolean).join(" ");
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

  // Mobile: Full-screen modal
  if (isMobile) {
    return (
      <>
        {/* Backdrop */}
        <div
          className="position-fixed top-0 start-0 w-100 h-100"
          style={{
            backgroundColor: "rgba(0,0,0,0.5)",
            zIndex: 1050,
          }}
          onClick={onClose}
        />

        {/* Full-screen modal */}
        <div
          className="position-fixed top-0 start-0 w-100 h-100 bg-body d-flex flex-column"
          style={{
            zIndex: 1051,
            paddingTop: "env(safe-area-inset-top)",
            paddingBottom: "env(safe-area-inset-bottom)",
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div
            className="d-flex align-items-center justify-content-between px-3 py-3"
            style={{ borderBottom: "1px solid #e9ecef" }}
          >
            <button
              className="btn btn-sm p-0"
              onClick={onClose}
              style={{
                background: "none",
                border: "none",
                color: "var(--bs-secondary-color)",
                width: "32px",
                height: "32px",
                borderRadius: "50%",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <X size={20} />
            </button>
            <h6 className="mb-0" style={{ fontSize: "1rem", fontWeight: 600 }}>
              {title}
            </h6>
            <div style={{ width: "32px" }} />
          </div>

          {error && (
            <div className="alert alert-danger mx-3 mt-3 mb-0" role="alert" style={{ fontSize: "0.875rem" }}>
              {error}
            </div>
          )}

          {/* Search / Add people - Only show if not read-only */}
          {!readOnly && (
            <div className="px-3 pt-3 pb-2">
              <div className="d-flex flex-column gap-2">
                <div className="position-relative">
                  <Search
                    size={18}
                    className="position-absolute text-muted"
                    style={{
                      left: 12,
                      top: "50%",
                      transform: "translateY(-50%)",
                      pointerEvents: "none",
                    }}
                  />
                  <input
                    className="form-control ps-5"
                    placeholder="Add people by their exact email address"
                    value={q}
                    onChange={(e) => {
                      setQ(e.target.value);
                      setShowSuggestions(true);
                    }}
                    onFocus={() => setShowSuggestions(true)}
                    disabled={loading}
                    style={{
                      fontSize: "0.9375rem",
                      height: 44,
                      border: "2px solid #e9ecef",
                      borderRadius: "12px",
                    }}
                  />

                  {/* Suggestions dropdown */}
                  {showSuggestions && suggestions.length > 0 && (
                    <div
                      className="position-absolute w-100 bg-body border rounded shadow-sm mt-1"
                      style={{ zIndex: 1052, maxHeight: 240, overflowY: "auto" }}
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
                            style={{ width: 40, height: 40, fontSize: "0.875rem", fontWeight: 600 }}
                          >
                            {getInitials(getDisplayName(person))}
                          </div>
                          <div className="flex-grow-1 text-start">
                            <div className="fw-medium" style={{ fontSize: "0.9375rem" }}>
                              {getDisplayName(person)}
                            </div>
                            {person.email && (
                              <div className="text-muted" style={{ fontSize: "0.8125rem" }}>{person.email}</div>
                            )}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Role selector and Add button when user is selected */}
                {selected && (
                  <div className="d-flex gap-2">
                    <select
                      className="form-select flex-fill"
                      value={role}
                      onChange={(e) => setRole(e.target.value as Role)}
                      disabled={loading}
                      style={{ fontSize: "0.9375rem", height: 44, borderRadius: "12px" }}
                    >
                      <option value="viewer">Viewer</option>
                      <option value="commenter">Commenter</option>
                    </select>
                    <button
                      className="btn btn-primary d-flex align-items-center justify-content-center gap-2"
                      onClick={addShare}
                      disabled={loading}
                      style={{ fontSize: "0.9375rem", height: 44, borderRadius: "12px", minWidth: 100 }}
                    >
                      <UserPlus size={18} />
                      Add
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* People with access list */}
          <div
            className={`px-3 py-2 flex-grow-1 ${readOnly ? "pt-3" : ""}`}
            style={{ overflow: "auto" }}
          >
            <div className="mb-2 d-flex align-items-center gap-2">
              <Users size={18} className="text-muted" />
              <small className="text-muted text-uppercase fw-semibold" style={{ fontSize: "0.75rem" }}>
                People with access
              </small>
            </div>

            <div
              className="d-flex flex-column gap-1"
            >
              {/* Owner */}
              {owner && (
                <div
                  className="d-flex align-items-center gap-2 p-2 mb-1 rounded"
                  style={{ backgroundColor: "var(--bs-body-bg)" }}
                >
                  <div
                    className="rounded-circle bg-success text-white d-flex align-items-center justify-content-center flex-shrink-0"
                    style={{ width: 40, height: 40, fontSize: "0.875rem", fontWeight: 600 }}
                  >
                    {getInitials(owner.username)}
                  </div>
                  <div className="flex-grow-1 min-width-0">
                    <div className="fw-medium" style={{ fontSize: "0.9375rem" }}>
                      {owner.username}{" "}
                      {currentUser?.username === owner.username && (
                        <span className="text-muted" style={{ fontSize: "0.8125rem" }}>(you)</span>
                      )}
                    </div>
                    {owner.email && (
                      <div className="text-muted" style={{ fontSize: "0.8125rem" }}>{owner.email}</div>
                    )}
                  </div>
                  <span
                    className="badge bg-success-subtle text-success"
                    style={{ fontSize: "0.75rem" }}
                  >
                    Owner
                  </span>
                </div>
              )}

              {/* Shared users */}
              {shares.length > 0 ? (
                shares.map((share) => (
                  <div
                    key={share.id}
                    className="d-flex align-items-center gap-2 p-2 mb-1 rounded"
                    style={{ backgroundColor: "var(--bs-body-bg)" }}
                  >
                    <div
                      className="rounded-circle bg-primary text-white d-flex align-items-center justify-content-center flex-shrink-0"
                      style={{ width: 40, height: 40, fontSize: "0.875rem", fontWeight: 600 }}
                    >
                      {getInitials(getDisplayName(share.user))}
                    </div>
                    <div className="flex-grow-1 min-width-0">
                      <div className="fw-medium" style={{ fontSize: "0.9375rem" }}>
                        {getDisplayName(share.user)}{" "}
                        {currentUser?.id === share.user.id && (
                          <span className="text-muted" style={{ fontSize: "0.8125rem" }}>(you)</span>
                        )}
                      </div>
                      {share.user.email && (
                        <div className="text-muted" style={{ fontSize: "0.8125rem" }}>{share.user.email}</div>
                      )}
                    </div>
                    {readOnly ? (
                      <span
                        className="badge bg-secondary-subtle text-secondary"
                        style={{ fontSize: "0.75rem", textTransform: "capitalize" }}
                      >
                        {share.role}
                      </span>
                    ) : (
                      <div className="d-flex flex-column gap-2">
                        <select
                          className="form-select form-select-sm"
                          style={{ fontSize: "0.875rem", minWidth: 110 }}
                          value={share.role}
                          onChange={(e) => changeRole(share, e.target.value as Role)}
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
                          style={{ fontSize: "0.8125rem" }}
                        >
                          Remove
                        </button>
                      </div>
                    )}
                  </div>
                ))
              ) : (
                !owner && (
                  <div className="text-center text-muted py-4" style={{ fontSize: "0.875rem" }}>
                    No one has access yet
                  </div>
                )
              )}
            </div>
          </div>

          {/* Footer */}
          <div className="px-3 py-3 border-top">
            <button
              className="btn btn-primary w-100"
              onClick={onClose}
              style={{
                fontSize: "0.9375rem",
                padding: "12px",
                borderRadius: "12px",
                fontWeight: 600,
              }}
            >
              Done
            </button>
          </div>
        </div>
      </>
    );
  }

  // Desktop: Centered modal
  return (
    <div
      className="position-fixed top-0 start-0 w-100 h-100 d-flex align-items-center justify-content-center"
      style={{ backgroundColor: "rgba(0,0,0,0.4)", backdropFilter: "blur(2px)", zIndex: 1050 }}
      onClick={onClose}
    >
      <div
        className="bg-body rounded-4 shadow-lg border overflow-hidden"
        style={{
          width: 480,
          maxWidth: "92vw",
          maxHeight: "85vh",
          display: "flex",
          flexDirection: "column",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 pt-4 pb-1">
          <h5 className="mb-0 fw-semibold text-truncate" style={{ fontSize: "1.05rem" }}>{title}</h5>
        </div>

        {error && (
          <div className="alert alert-danger mx-4 mt-3 mb-0" role="alert">
            {error}
          </div>
        )}

        {/* Search / Add people - Only show if not read-only */}
        {!readOnly && (
          <div className="px-4 pt-3 pb-2">
            <div className="d-flex gap-2">
              <div className="position-relative flex-grow-1">
                <Search
                  size={16}
                  className="position-absolute text-muted"
                  style={{
                    left: 12,
                    top: "50%",
                    transform: "translateY(-50%)",
                    pointerEvents: "none",
                  }}
                />
                <input
                  className="form-control ps-5"
                  placeholder="Add people by their exact email address"
                  value={q}
                  onChange={(e) => {
                    setQ(e.target.value);
                    setShowSuggestions(true);
                  }}
                  onFocus={() => setShowSuggestions(true)}
                  disabled={loading}
                  style={{
                    fontSize: "0.9375rem",
                    height: 38,
                    border: "1px solid #dee2e6",
                  }}
                />

                {/* Suggestions dropdown */}
                {showSuggestions && suggestions.length > 0 && (
                  <div
                    className="position-absolute w-100 bg-body border rounded shadow-sm mt-1"
                    style={{ zIndex: 1051, maxHeight: 240, overflowY: "auto" }}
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
                          style={{ width: 32, height: 32, fontSize: "0.75rem", fontWeight: 600 }}
                        >
                          {getInitials(getDisplayName(person))}
                        </div>
                        <div className="flex-grow-1 text-start">
                          <div className="fw-medium" style={{ fontSize: "0.9375rem" }}>
                            {getDisplayName(person)}
                          </div>
                          {person.email && (
                            <div className="text-muted small">{person.email}</div>
                          )}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Role selector and Add button when user is selected */}
              {selected && (
                <>
                  <select
                    className="form-select"
                    value={role}
                    onChange={(e) => setRole(e.target.value as Role)}
                    disabled={loading}
                    style={{ fontSize: "0.9375rem", width: "auto", minWidth: 130 }}
                  >
                    <option value="viewer">Viewer</option>
                    <option value="commenter">Commenter</option>
                  </select>
                  <button
                    className="btn btn-primary d-flex align-items-center gap-2"
                    onClick={addShare}
                    disabled={loading}
                  >
                    <UserPlus size={18} />
                    Add
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {/* People with access list */}
        <div
          className={`px-4 py-2 flex-grow-1 ${readOnly ? "pt-3" : ""}`}
          style={{
            overflow: "auto",
            maxHeight: "50vh",
            minHeight: 200,
          }}
        >
          <div className="mb-2 d-flex align-items-center gap-2">
            <Users size={16} className="text-muted" />
            <small className="text-muted text-uppercase fw-semibold">
              People with access
            </small>
          </div>

          <div
            className="d-flex flex-column gap-1"
          >
            {/* Owner */}
            {owner && (
              <div
                className="d-flex align-items-center gap-2 p-2 mb-1 rounded"
                style={{ backgroundColor: "var(--bs-body-bg)" }}
              >
                <div
                  className="rounded-circle bg-success text-white d-flex align-items-center justify-content-center flex-shrink-0"
                  style={{ width: 36, height: 36, fontSize: "0.75rem", fontWeight: 600 }}
                >
                  {getInitials(owner.username)}
                </div>
                <div className="flex-grow-1 min-width-0">
                  <div className="fw-medium" style={{ fontSize: "0.9375rem" }}>
                    {owner.username}{" "}
                    {currentUser?.username === owner.username && (
                      <span className="text-muted small">(you)</span>
                    )}
                  </div>
                  {owner.email && (
                    <div className="text-muted small">{owner.email}</div>
                  )}
                </div>
                <span
                  className="badge bg-success-subtle text-success"
                  style={{ fontSize: "0.75rem" }}
                >
                  Owner
                </span>
              </div>
            )}

            {/* Shared users */}
            {shares.length > 0 ? (
              shares.map((share) => (
                <div
                  key={share.id}
                  className="d-flex align-items-center gap-2 p-2 mb-1 rounded"
                  style={{ backgroundColor: "var(--bs-body-bg)" }}
                >
                  <div
                    className="rounded-circle bg-primary text-white d-flex align-items-center justify-content-center flex-shrink-0"
                    style={{ width: 36, height: 36, fontSize: "0.75rem", fontWeight: 600 }}
                  >
                    {getInitials(getDisplayName(share.user))}
                  </div>
                  <div className="flex-grow-1 min-width-0">
                    <div className="fw-medium" style={{ fontSize: "0.9375rem" }}>
                      {getDisplayName(share.user)}{" "}
                      {currentUser?.id === share.user.id && (
                        <span className="text-muted small">(you)</span>
                      )}
                    </div>
                    {share.user.email && (
                      <div className="text-muted small">{share.user.email}</div>
                    )}
                  </div>
                  {readOnly ? (
                    <span
                      className="badge bg-secondary-subtle text-secondary"
                      style={{ fontSize: "0.75rem", textTransform: "capitalize" }}
                    >
                      {share.role}
                    </span>
                  ) : (
                    <>
                      <select
                        className="form-select form-select-sm"
                        style={{ width: "auto", minWidth: 110 }}
                        value={share.role}
                        onChange={(e) => changeRole(share, e.target.value as Role)}
                        disabled={loading}
                      >
                        <option value="viewer">Viewer</option>
                        <option value="commenter">Commenter</option>
                      </select>
                      <button
                        className="btn btn-sm btn-outline-danger d-flex align-items-center justify-content-center"
                        onClick={() => removeShare(share)}
                        disabled={loading}
                        title="Remove access"
                        style={{ width: 32, height: 32, padding: 0 }}
                      >
                        <X size={16} />
                      </button>
                    </>
                  )}
                </div>
              ))
            ) : (
              !owner && (
                <div className="text-center text-muted py-4" style={{ fontSize: "0.875rem" }}>
                  No one has access yet
                </div>
              )
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 pt-2 pb-4">
          <div className="d-flex justify-content-end">
            <button
              className="btn btn-primary rounded-pill px-4"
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
