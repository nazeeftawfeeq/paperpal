import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  BarChart3,
  Loader2,
  Monitor,
  Moon,
  Puzzle,
  Sun,
  Trash2,
  User as UserIcon,
} from "lucide-react";
import { Link } from "react-router-dom";
import { toast } from "sonner";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Separator } from "../../components/ui/separator";
import { Skeleton } from "../../components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../components/ui/tabs";
import { useTheme } from "../../contexts/ThemeContext";
import type { ThemePreference } from "../../contexts/theme";
import { useUsage } from "../../contexts/UsageContext";
import { useUser } from "../../contexts/useUser";
import {
  deleteAccount,
  updateProfile,
  type QuotaName,
  type QuotaUsage,
} from "../../lib/api";
import { displayName, userInitials } from "../../lib/auth";
import { apiErrorMessage } from "../../lib/errors";
import { cn } from "../../lib/utils";
import { ExtensionSettings } from "../extension/ExtensionSettings";
import {
  DELETE_CONFIRM_PHRASE,
  formatJoinedDate,
  formatQuotaAmount,
  formatResetTime,
  providerLabel,
  quotaPercent,
  validateDisplayName,
} from "./settingsUtils";

export type SettingsTab = "profile" | "usage" | "extension";

export interface SettingsModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialTab?: SettingsTab;
}

const APPEARANCE_OPTIONS: ReadonlyArray<{
  value: ThemePreference;
  label: string;
  icon: typeof Sun;
}> = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
];

const LIBRARY_QUOTAS: ReadonlyArray<{ key: QuotaName; label: string }> = [
  { key: "documents", label: "Documents" },
  { key: "storage", label: "Storage" },
  { key: "ocr_pages", label: "OCR pages" },
];

const DAILY_QUOTAS: ReadonlyArray<{ key: QuotaName; label: string }> = [
  { key: "ai_questions", label: "AI questions" },
  { key: "voice", label: "Voice questions" },
  { key: "clips", label: "Articles" },
];

function QuotaRow({ label, quota }: { label: string; quota: QuotaUsage }) {
  const { used, limit } = formatQuotaAmount(quota);
  const pct = quotaPercent(quota);
  const barTone =
    pct !== null && pct >= 100
      ? "bg-destructive"
      : pct !== null && pct >= 80
        ? "bg-amber-500"
        : "bg-primary";

  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="font-medium text-foreground">{label}</span>
        <span className="tabular-nums text-muted-foreground">
          <span className="font-medium text-foreground">{used}</span>
          {limit !== null ? ` / ${limit}` : " · Unlimited"}
        </span>
      </div>
      {pct !== null && (
        <div
          role="progressbar"
          aria-label={label}
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
          className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
        >
          <div
            className={cn("h-full rounded-full transition-all", barTone)}
            style={{ width: `${pct}%` }}
          />
        </div>
      )}
    </div>
  );
}

export function SettingsModal({
  open,
  onOpenChange,
  initialTab = "profile",
}: SettingsModalProps) {
  const { currentUser, isDemo, setCurrentUser } = useUser();
  const { usage, refreshUsage } = useUsage();
  const { preference, setPreference } = useTheme();

  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [saving, setSaving] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const wasOpenRef = useRef(false);

  // Sync form state, active tab, and fresh usage only on the closed -> open transition
  useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!justOpened) return;
    setTab(initialTab);
    setFirstName(currentUser?.first_name ?? "");
    setLastName(currentUser?.last_name ?? "");
    setProfileError(null);
    void refreshUsage();
  }, [open, initialTab, currentUser?.first_name, currentUser?.last_name, refreshUsage]);

  const savedFirst = (currentUser?.first_name ?? "").trim();
  const savedLast = (currentUser?.last_name ?? "").trim();
  const isDirty = firstName.trim() !== savedFirst || lastName.trim() !== savedLast;

  const previewName = displayName(
    currentUser
      ? {
          username: currentUser.username,
          first_name: firstName,
          last_name: lastName,
        }
      : null,
  );
  const joinedLabel = formatJoinedDate(currentUser?.date_joined);
  const providers = (currentUser?.providers ?? []).map(providerLabel).filter(Boolean);
  const isStaff = Boolean(currentUser?.is_staff);
  const canDelete = Boolean(currentUser && !isDemo && !isStaff);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isDemo || saving) return;

    const validationError = validateDisplayName(firstName, lastName);
    if (validationError) {
      setProfileError(validationError);
      return;
    }

    setSaving(true);
    setProfileError(null);
    try {
      const updated = await updateProfile({
        first_name: firstName.trim(),
        last_name: lastName.trim(),
      });
      setCurrentUser(updated);
      setFirstName(updated.first_name ?? "");
      setLastName(updated.last_name ?? "");
      toast.success("Display name updated");
    } catch (err) {
      setProfileError(apiErrorMessage(err, "Couldn't save your profile. Please try again."));
    } finally {
      setSaving(false);
    }
  };

  const handleOpenDeleteDialog = () => {
    setDeleteConfirm("");
    setDeleteError(null);
    setDeleteDialogOpen(true);
  };

  const handleConfirmDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canDelete || deleting || deleteConfirm.trim() !== DELETE_CONFIRM_PHRASE) return;

    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteAccount();
      setCurrentUser(null);
      setDeleteDialogOpen(false);
      onOpenChange(false);
      window.location.replace("/login");
    } catch (err) {
      setDeleteError(apiErrorMessage(err, "Couldn't delete your account. Please try again."));
      setDeleting(false);
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="flex max-h-[85dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-[520px]">
          <Tabs
            value={tab}
            onValueChange={(v) => setTab(v as SettingsTab)}
            className="flex min-h-0 flex-1 flex-col gap-0"
          >
            <DialogHeader className="shrink-0 border-b border-border px-5 pt-5 pb-4 sm:px-6">
              <DialogTitle>Settings</DialogTitle>
              <DialogDescription>
                Manage your display name, appearance, account usage, and Chrome extension.
              </DialogDescription>
              <TabsList className="mt-3 grid w-full grid-cols-3">
                <TabsTrigger value="profile">
                  <UserIcon className="size-3.5" aria-hidden />
                  <span>Profile</span>
                </TabsTrigger>
                <TabsTrigger value="usage">
                  <BarChart3 className="size-3.5" aria-hidden />
                  <span>Usage</span>
                </TabsTrigger>
                <TabsTrigger value="extension">
                  <Puzzle className="size-3.5" aria-hidden />
                  <span>Extension</span>
                </TabsTrigger>
              </TabsList>
            </DialogHeader>

            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-6">
              <TabsContent value="profile" className="mt-0 space-y-5">
                {isDemo && (
                  <div
                    role="status"
                    className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/45 px-3.5 py-2.5 text-xs leading-relaxed text-muted-foreground"
                  >
                    <AlertCircle className="mt-0.5 size-4 shrink-0 text-foreground/70" aria-hidden />
                    <span>
                      You&apos;re using the shared demo account. Profile changes and account
                      deletion are disabled.
                    </span>
                  </div>
                )}

                {/* Identity summary */}
                {currentUser && (
                  <div className="flex items-center gap-3 rounded-lg border border-border bg-muted/35 px-3.5 py-3">
                    <span
                      aria-hidden
                      className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/12 text-sm font-semibold text-primary"
                    >
                      {userInitials(previewName)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-sm font-medium text-foreground">
                          {previewName}
                        </span>
                        {isDemo && (
                          <Badge variant="secondary" className="h-5 px-1.5 text-[11px]">
                            Demo
                          </Badge>
                        )}
                        {providers.map((provider) => (
                          <Badge key={provider} variant="outline" className="h-5 px-1.5 text-[11px]">
                            {provider}
                          </Badge>
                        ))}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                        {currentUser.email && (
                          <span className="truncate">{currentUser.email}</span>
                        )}
                        {joinedLabel && (
                          <span className="shrink-0">· Joined {joinedLabel}</span>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {/* Display name form */}
                <form onSubmit={(e) => void handleSaveProfile(e)} className="space-y-3">
                  <div>
                    <h3 className="text-sm font-medium text-foreground">Display name</h3>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Shown on shared papers, folders, annotations, and comments.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <label
                        htmlFor="settings-first-name"
                        className="block text-xs font-medium text-foreground"
                      >
                        First name
                      </label>
                      <Input
                        id="settings-first-name"
                        value={firstName}
                        onChange={(e) => {
                          setFirstName(e.target.value);
                          if (profileError) setProfileError(null);
                        }}
                        maxLength={150}
                        placeholder="First name"
                        disabled={isDemo || saving}
                        aria-invalid={Boolean(profileError)}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="settings-last-name"
                        className="block text-xs font-medium text-foreground"
                      >
                        Last name
                      </label>
                      <Input
                        id="settings-last-name"
                        value={lastName}
                        onChange={(e) => {
                          setLastName(e.target.value);
                          if (profileError) setProfileError(null);
                        }}
                        maxLength={150}
                        placeholder="Last name"
                        disabled={isDemo || saving}
                        aria-invalid={Boolean(profileError)}
                      />
                    </div>
                  </div>

                  {profileError && (
                    <div
                      role="alert"
                      className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
                    >
                      {profileError}
                    </div>
                  )}

                  {!isDemo && (
                    <div className="flex justify-end">
                      <Button
                        type="submit"
                        size="sm"
                        disabled={!isDirty || saving}
                      >
                        {saving && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
                        <span>{saving ? "Saving…" : "Save changes"}</span>
                      </Button>
                    </div>
                  )}
                </form>

                <Separator />

                {/* Appearance */}
                <div className="space-y-2.5">
                  <div>
                    <h3 className="text-sm font-medium text-foreground">Appearance</h3>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Choose how PaperPal looks on this device.
                    </p>
                  </div>

                  <div
                    role="radiogroup"
                    aria-label="Appearance"
                    className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1"
                  >
                    {APPEARANCE_OPTIONS.map(({ value, label, icon: Icon }) => {
                      const active = preference === value;
                      return (
                        <button
                          key={value}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() => setPreference(value)}
                          className={cn(
                            "flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-all",
                            active
                              ? "bg-background text-foreground shadow-xs"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          <Icon className="size-3.5" aria-hidden />
                          <span>{label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <Separator />

                {/* Danger zone */}
                <div className="rounded-lg border border-destructive/25 bg-destructive/[0.03] p-3.5">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="space-y-0.5">
                      <h3 className="text-sm font-medium text-foreground">Delete account</h3>
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        {isDemo
                          ? "The shared demo account cannot be deleted."
                          : isStaff
                            ? "Staff accounts must be managed in the admin panel."
                            : "Permanently remove your account, uploaded papers, notes, and annotations."}
                      </p>
                    </div>
                    {canDelete && (
                      <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        className="shrink-0"
                        onClick={handleOpenDeleteDialog}
                      >
                        <Trash2 className="size-3.5" aria-hidden />
                        <span>Delete account</span>
                      </Button>
                    )}
                  </div>
                </div>

                <p className="text-xs text-muted-foreground">
                  <Link
                    to="/privacy"
                    className="font-medium text-foreground/80 underline-offset-4 transition-colors hover:text-foreground hover:underline"
                  >
                    How PaperPal handles your data →
                  </Link>
                </p>
              </TabsContent>

              <TabsContent value="usage" className="mt-0 space-y-5">
                {!usage ? (
                  <div className="space-y-4" aria-busy aria-label="Loading usage">
                    {[0, 1, 2, 3].map((i) => (
                      <div key={i} className="space-y-1.5">
                        <div className="flex justify-between">
                          <Skeleton className="h-3.5 w-24" />
                          <Skeleton className="h-3.5 w-16" />
                        </div>
                        <Skeleton className="h-1.5 w-full rounded-full" />
                      </div>
                    ))}
                  </div>
                ) : (
                  <>
                    {usage.exempt && (
                      <div className="rounded-lg border border-border bg-muted/45 px-3.5 py-2.5 text-xs text-muted-foreground">
                        Staff account — personal usage limits are lifted.
                      </div>
                    )}

                    {usage.shared_pool && (
                      <div className="rounded-lg border border-border bg-muted/45 px-3.5 py-2.5 text-xs text-muted-foreground">
                        Demo limits are shared across everyone trying the demo.
                      </div>
                    )}

                    {!usage.ai.enabled && usage.ai.message && (
                      <div
                        role="status"
                        className="flex items-start gap-2 rounded-lg border border-border bg-muted/45 px-3.5 py-2.5 text-xs text-muted-foreground"
                      >
                        <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                        <span>{usage.ai.message}</span>
                      </div>
                    )}

                    {!usage.uploads.enabled && usage.uploads.message && (
                      <div
                        role="status"
                        className="flex items-start gap-2 rounded-lg border border-border bg-muted/45 px-3.5 py-2.5 text-xs text-muted-foreground"
                      >
                        <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                        <span>{usage.uploads.message}</span>
                      </div>
                    )}

                    <section className="space-y-3">
                      <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                        Library
                      </h3>
                      <div className="space-y-3.5">
                        {LIBRARY_QUOTAS.map(({ key, label }) => (
                          <QuotaRow key={key} label={label} quota={usage.quotas[key]} />
                        ))}
                      </div>
                    </section>

                    <Separator />

                    <section className="space-y-3">
                      <div className="flex items-baseline justify-between gap-2">
                        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                          Daily
                        </h3>
                        <span className="text-[11px] text-muted-foreground">
                          Resets at {formatResetTime(usage.resets_at)} (00:00 UTC)
                        </span>
                      </div>
                      <div className="space-y-3.5">
                        {DAILY_QUOTAS.map(({ key, label }) => (
                          <QuotaRow key={key} label={label} quota={usage.quotas[key]} />
                        ))}
                      </div>
                    </section>

                    <Separator />

                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                      Per-upload limits: up to {usage.limits.max_upload_mb} MB per PDF,{" "}
                      {usage.limits.max_pages_per_doc} pages indexed for AI, and{" "}
                      {usage.limits.max_voice_seconds}s per voice question.
                    </p>
                  </>
                )}
              </TabsContent>

              <TabsContent value="extension" className="mt-0">
                <ExtensionSettings />
              </TabsContent>
            </div>
          </Tabs>
        </DialogContent>
      </Dialog>

      {/* Typed confirmation dialog for permanent account deletion */}
      <Dialog
        open={deleteDialogOpen}
        onOpenChange={(next) => {
          if (deleting) return;
          setDeleteDialogOpen(next);
          if (!next) {
            setDeleteConfirm("");
            setDeleteError(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-[420px]">
          <form onSubmit={(e) => void handleConfirmDelete(e)} className="space-y-4">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-destructive">
                <AlertTriangle className="size-4 shrink-0" aria-hidden />
                <span>Delete your account?</span>
              </DialogTitle>
              <DialogDescription>
                This permanently deletes your account, all uploaded PDFs, folders, annotations,
                comments, private notebooks, saved articles, and Chrome extension connections. This
                action cannot be undone.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-1.5">
              <label
                htmlFor="settings-delete-confirm"
                className="block text-xs font-medium text-foreground"
              >
                Type{" "}
                <span className="rounded bg-muted px-1 py-0.5 font-mono text-[11px] font-semibold">
                  {DELETE_CONFIRM_PHRASE}
                </span>{" "}
                to confirm
              </label>
              <Input
                id="settings-delete-confirm"
                value={deleteConfirm}
                onChange={(e) => {
                  setDeleteConfirm(e.target.value);
                  if (deleteError) setDeleteError(null);
                }}
                placeholder={DELETE_CONFIRM_PHRASE}
                autoComplete="off"
                disabled={deleting}
              />
            </div>

            {deleteError && (
              <div
                role="alert"
                className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
              >
                {deleteError}
              </div>
            )}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={deleting}
                onClick={() => setDeleteDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="destructive"
                disabled={deleting || deleteConfirm.trim() !== DELETE_CONFIRM_PHRASE}
              >
                {deleting && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
                <span>{deleting ? "Deleting…" : "Delete permanently"}</span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
