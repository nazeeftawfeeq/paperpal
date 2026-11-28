import { useEffect, useState } from "react";
import { Loader2, UserPlus, Users, X } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "../../../components/ui/badge";
import { Button } from "../../../components/ui/button";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../../components/ui/dialog";
import { Input } from "../../../components/ui/input";
import { Skeleton } from "../../../components/ui/skeleton";
import { useUser } from "../../../contexts/useUser";
import {
  createDocumentShare,
  createFolderShare,
  deleteShare,
  getDocument,
  getFolder,
  listDocumentShares,
  listFolderShares,
  searchUsers,
  updateShare,
  type ShareRole,
  type ShareUser,
} from "../../../lib/api";
import { userInitials } from "../../../lib/auth";
import { apiErrorMessage } from "../../../lib/errors";

export type ShareModalProps = {
  kind: "folder" | "document";
  targetId: number;
  targetName: string;
  isOpen: boolean;
  onClose: () => void;
  onSharesChange?: () => void;
  /** If true, hides invite, role change, and remove controls. */
  readOnly?: boolean;
};

type ShareRow = {
  id: number;
  user: ShareUser;
  role: ShareRole;
  can_reshare: boolean;
};

function personLabel(person: Pick<ShareUser, "username" | "first_name" | "last_name">): string {
  const full = [person.first_name, person.last_name].filter(Boolean).join(" ").trim();
  return full || person.username;
}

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
  const [loading, setLoading] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [busyRowId, setBusyRowId] = useState<number | null>(null);
  const [ownerUsername, setOwnerUsername] = useState<string | null>(null);
  const [shares, setShares] = useState<ShareRow[]>([]);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<ShareRole>("viewer");
  const [error, setError] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<ShareRow | null>(null);

  useEffect(() => {
    if (!isOpen || !targetId) return;
    let alive = true;
    setLoading(true);
    setError(null);
    setEmail("");
    setRole("viewer");

    Promise.all([
      kind === "folder" ? getFolder(targetId) : getDocument(targetId),
      kind === "folder" ? listFolderShares(targetId) : listDocumentShares(targetId),
    ])
      .then(([item, data]) => {
        if (!alive) return;
        setOwnerUsername(item.owner || null);
        setShares(
          data.map((s) => ({
            id: s.id,
            user: s.user,
            role: s.role,
            can_reshare: s.can_reshare,
          })),
        );
      })
      .catch((err) => {
        if (!alive) return;
        setError(apiErrorMessage(err, "Couldn't load sharing details."));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [isOpen, kind, targetId]);

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = email.trim();
    if (!trimmed) return;

    setInviting(true);
    setError(null);
    try {
      const matches = await searchUsers(trimmed);
      if (matches.length === 0) {
        setError("No PaperPal account found with that exact email address.");
        return;
      }

      const target = matches[0];
      if (target.id === currentUser?.id || target.username === ownerUsername) {
        setError("You already own this item.");
        return;
      }
      if (shares.some((s) => s.user.id === target.id)) {
        setError(`${personLabel(target)} already has access.`);
        return;
      }

      const created =
        kind === "folder"
          ? await createFolderShare({ folder: targetId, user_id: target.id, role })
          : await createDocumentShare({ document: targetId, user_id: target.id, role });

      setShares((prev) => {
        const row: ShareRow = {
          id: created.id,
          user: created.user,
          role: created.role,
          can_reshare: !!created.can_reshare,
        };
        const idx = prev.findIndex((s) => s.user.id === row.user.id);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = row;
          return next;
        }
        return [...prev, row];
      });

      setEmail("");
      setRole("viewer");
      onSharesChange?.();
      toast.success(`Shared with ${personLabel(created.user)}`);
    } catch (err) {
      setError(apiErrorMessage(err, "Couldn't share right now. Please try again."));
    } finally {
      setInviting(false);
    }
  };

  const handleChangeRole = async (row: ShareRow, nextRole: ShareRole) => {
    if (row.role === nextRole) return;
    setBusyRowId(row.id);
    setError(null);
    try {
      await updateShare(kind, row.id, { role: nextRole });
      setShares((prev) => prev.map((s) => (s.id === row.id ? { ...s, role: nextRole } : s)));
      onSharesChange?.();
      toast.success(`Updated ${personLabel(row.user)} to ${nextRole}`);
    } catch (err) {
      toast.error(apiErrorMessage(err, "Couldn't update role."));
    } finally {
      setBusyRowId(null);
    }
  };

  const handleConfirmRemove = async () => {
    if (!removeTarget) return;
    const target = removeTarget;
    setBusyRowId(target.id);
    try {
      await deleteShare(kind, target.id);
      setShares((prev) => prev.filter((s) => s.id !== target.id));
      onSharesChange?.();
      toast.success(`Removed ${personLabel(target.user)}'s access`);
    } catch (err) {
      toast.error(apiErrorMessage(err, "Couldn't remove access."));
    } finally {
      setBusyRowId(null);
      setRemoveTarget(null);
    }
  };

  return (
    <>
      <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
        <DialogContent className="tw:sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="tw:truncate tw:pr-6">
              {readOnly ? "Shared with" : "Share"}
            </DialogTitle>
            <DialogDescription className="tw:truncate">{targetName}</DialogDescription>
          </DialogHeader>

          {error && (
            <div
              role="alert"
              className="tw:rounded-lg tw:border tw:border-destructive/30 tw:bg-destructive/5 tw:px-3 tw:py-2 tw:text-xs tw:text-destructive"
            >
              {error}
            </div>
          )}

          {/* Exact-email invite form */}
          {!readOnly && (
            <form onSubmit={(e) => void handleInvite(e)} className="tw:flex tw:flex-col tw:gap-2">
              <div className="tw:flex tw:flex-col tw:gap-2 tw:sm:flex-row">
                <Input
                  type="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder="Collaborator's exact email"
                  aria-label="Collaborator's exact email"
                  disabled={inviting || loading}
                  className="tw:flex-1"
                />
                <div className="tw:flex tw:gap-2">
                  <select
                    value={role}
                    onChange={(e) => setRole(e.target.value as ShareRole)}
                    aria-label="Permission role"
                    disabled={inviting || loading}
                    className="tw:h-9 tw:rounded-md tw:border tw:border-input tw:bg-background tw:px-2.5 tw:text-sm tw:text-foreground tw:outline-none tw:focus-visible:border-ring tw:focus-visible:ring-[3px] tw:focus-visible:ring-ring/40"
                  >
                    <option value="viewer">Viewer</option>
                    <option value="commenter">Commenter</option>
                  </select>
                  <Button type="submit" disabled={inviting || loading || !email.trim()}>
                    {inviting ? (
                      <Loader2 className="tw:size-4 tw:animate-spin" aria-hidden />
                    ) : (
                      <UserPlus className="tw:size-4" aria-hidden />
                    )}
                    Invite
                  </Button>
                </div>
              </div>
              <p className="tw:text-[11px] tw:text-muted-foreground">
                Viewers can read and ask AI. Commenters can also highlight, annotate, and reply.
              </p>
            </form>
          )}

          {/* People with access */}
          <div className="tw:flex tw:flex-col tw:gap-2">
            <div className="tw:flex tw:items-center tw:gap-1.5 tw:text-xs tw:font-medium tw:text-muted-foreground">
              <Users className="tw:size-3.5" aria-hidden />
              <span>People with access</span>
            </div>

            <div className="tw:max-h-64 tw:divide-y tw:divide-border tw:overflow-y-auto tw:rounded-lg tw:border tw:border-border">
              {loading ? (
                <div className="tw:space-y-3 tw:p-3" aria-busy aria-label="Loading people with access">
                  {[0, 1].map((i) => (
                    <div key={i} className="tw:flex tw:items-center tw:gap-2.5">
                      <Skeleton className="tw:size-8 tw:rounded-full" />
                      <div className="tw:flex-1 tw:space-y-1.5">
                        <Skeleton className="tw:h-3.5 tw:w-32" />
                        <Skeleton className="tw:h-3 tw:w-44" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <>
                  {ownerUsername && (
                    <div className="tw:flex tw:items-center tw:gap-2.5 tw:px-3 tw:py-2.5">
                      <div
                        aria-hidden
                        className="tw:flex tw:size-8 tw:shrink-0 tw:items-center tw:justify-center tw:rounded-full tw:bg-primary/12 tw:text-xs tw:font-semibold tw:text-primary"
                      >
                        {userInitials(ownerUsername)}
                      </div>
                      <div className="tw:min-w-0 tw:flex-1">
                        <div className="tw:truncate tw:text-sm tw:font-medium tw:text-foreground">
                          {ownerUsername}
                          {currentUser?.username === ownerUsername && (
                            <span className="tw:ml-1.5 tw:text-xs tw:font-normal tw:text-muted-foreground">
                              (you)
                            </span>
                          )}
                        </div>
                      </div>
                      <Badge variant="secondary">Owner</Badge>
                    </div>
                  )}

                  {shares.map((share) => {
                    const name = personLabel(share.user);
                    const isSelf = currentUser?.id === share.user.id;
                    const rowBusy = busyRowId === share.id;
                    return (
                      <div key={share.id} className="tw:flex tw:items-center tw:gap-2.5 tw:px-3 tw:py-2.5">
                        <div
                          aria-hidden
                          className="tw:flex tw:size-8 tw:shrink-0 tw:items-center tw:justify-center tw:rounded-full tw:bg-muted tw:text-xs tw:font-semibold tw:text-foreground/80"
                        >
                          {userInitials(name)}
                        </div>
                        <div className="tw:min-w-0 tw:flex-1">
                          <div className="tw:truncate tw:text-sm tw:font-medium tw:text-foreground">
                            {name}
                            {isSelf && (
                              <span className="tw:ml-1.5 tw:text-xs tw:font-normal tw:text-muted-foreground">
                                (you)
                              </span>
                            )}
                          </div>
                          {share.user.email && (
                            <div className="tw:truncate tw:text-xs tw:text-muted-foreground">
                              {share.user.email}
                            </div>
                          )}
                        </div>

                        {readOnly ? (
                          <Badge variant="outline" className="tw:capitalize">
                            {share.role}
                          </Badge>
                        ) : (
                          <div className="tw:flex tw:shrink-0 tw:items-center tw:gap-1.5">
                            <select
                              value={share.role}
                              onChange={(e) => void handleChangeRole(share, e.target.value as ShareRole)}
                              aria-label={`Role for ${name}`}
                              disabled={rowBusy}
                              className="tw:h-8 tw:rounded-md tw:border tw:border-input tw:bg-background tw:px-2 tw:text-xs tw:text-foreground tw:outline-none tw:focus-visible:border-ring tw:focus-visible:ring-[3px] tw:focus-visible:ring-ring/40"
                            >
                              <option value="viewer">Viewer</option>
                              <option value="commenter">Commenter</option>
                            </select>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              disabled={rowBusy}
                              onClick={() => setRemoveTarget(share)}
                              aria-label={`Remove ${name}'s access`}
                              className="pp-compact-icon tw:size-8 tw:text-muted-foreground tw:hover:bg-destructive/10 tw:hover:text-destructive"
                            >
                              <X className="tw:size-4" aria-hidden />
                            </Button>
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {!ownerUsername && shares.length === 0 && (
                    <div className="tw:px-3 tw:py-6 tw:text-center tw:text-xs tw:text-muted-foreground">
                      No one else has access yet.
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!removeTarget}
        onOpenChange={(open) => !open && setRemoveTarget(null)}
        title="Remove access"
        description={
          removeTarget
            ? `Remove ${personLabel(removeTarget.user)}'s access to "${targetName}"?`
            : ""
        }
        confirmLabel="Remove"
        onConfirm={handleConfirmRemove}
      />
    </>
  );
}
