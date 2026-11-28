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
import { displayName, userInitials } from "../../../lib/auth";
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
  const [ownerDisplayName, setOwnerDisplayName] = useState<string | null>(null);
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
        setOwnerDisplayName(item.owner_display_name || item.owner || null);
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
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="truncate pr-6">
              {readOnly ? "Shared with" : "Share"}
            </DialogTitle>
            <DialogDescription className="truncate">{targetName}</DialogDescription>
          </DialogHeader>

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </div>
          )}

          {/* Exact-email invite form */}
          {!readOnly && (
            <form onSubmit={(e) => void handleInvite(e)} className="flex flex-col gap-2">
              <div className="flex flex-col gap-2 sm:flex-row">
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
                  className="flex-1"
                />
                <div className="flex gap-2">
                  <select
                    value={role}
                    onChange={(e) => setRole(e.target.value as ShareRole)}
                    aria-label="Permission role"
                    disabled={inviting || loading}
                    className="h-9 rounded-md border border-input bg-background px-2.5 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40"
                  >
                    <option value="viewer">Viewer</option>
                    <option value="commenter">Commenter</option>
                  </select>
                  <Button type="submit" disabled={inviting || loading || !email.trim()}>
                    {inviting ? (
                      <Loader2 className="size-4 animate-spin" aria-hidden />
                    ) : (
                      <UserPlus className="size-4" aria-hidden />
                    )}
                    Invite
                  </Button>
                </div>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Viewers can read and ask AI. Commenters can also highlight, annotate, and reply.
              </p>
            </form>
          )}

          {/* People with access */}
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <Users className="size-3.5" aria-hidden />
              <span>People with access</span>
            </div>

            <div className="max-h-64 divide-y divide-border overflow-y-auto rounded-lg border border-border">
              {loading ? (
                <div className="space-y-3 p-3" aria-busy aria-label="Loading people with access">
                  {[0, 1].map((i) => (
                    <div key={i} className="flex items-center gap-2.5">
                      <Skeleton className="size-8 rounded-full" />
                      <div className="flex-1 space-y-1.5">
                        <Skeleton className="h-3.5 w-32" />
                        <Skeleton className="h-3 w-44" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <>
                  {ownerUsername &&
                    (() => {
                      const isOwnerSelf = currentUser?.username === ownerUsername;
                      const ownerLabel = isOwnerSelf
                        ? displayName(currentUser)
                        : ownerDisplayName || ownerUsername;
                      return (
                        <div className="flex items-center gap-2.5 px-3 py-2.5">
                          <div
                            aria-hidden
                            className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/12 text-xs font-semibold text-primary"
                          >
                            {userInitials(ownerLabel)}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-medium text-foreground">
                              {ownerLabel}
                              {isOwnerSelf && (
                                <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                                  (you)
                                </span>
                              )}
                            </div>
                          </div>
                          <Badge variant="secondary">Owner</Badge>
                        </div>
                      );
                    })()}

                  {shares.map((share) => {
                    const name = personLabel(share.user);
                    const isSelf = currentUser?.id === share.user.id;
                    const rowBusy = busyRowId === share.id;
                    return (
                      <div key={share.id} className="flex items-center gap-2.5 px-3 py-2.5">
                        <div
                          aria-hidden
                          className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-foreground/80"
                        >
                          {userInitials(name)}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-medium text-foreground">
                            {name}
                            {isSelf && (
                              <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                                (you)
                              </span>
                            )}
                          </div>
                          {share.user.email && (
                            <div className="truncate text-xs text-muted-foreground">
                              {share.user.email}
                            </div>
                          )}
                        </div>

                        {readOnly ? (
                          <Badge variant="outline" className="capitalize">
                            {share.role}
                          </Badge>
                        ) : (
                          <div className="flex shrink-0 items-center gap-1.5">
                            <select
                              value={share.role}
                              onChange={(e) => void handleChangeRole(share, e.target.value as ShareRole)}
                              aria-label={`Role for ${name}`}
                              disabled={rowBusy}
                              className="h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40"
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
                              className="size-8 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                            >
                              <X className="size-4" aria-hidden />
                            </Button>
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {!ownerUsername && shares.length === 0 && (
                    <div className="px-3 py-6 text-center text-xs text-muted-foreground">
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
