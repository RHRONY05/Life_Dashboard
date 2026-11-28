"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ApiKeyDto, Scope } from "@/lib/schemas";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/Dialog";
import { showToast } from "@/components/ui/Toast";
import { AlertTriangle, Loader2, Shield } from "lucide-react";
import {
  ConfirmDeleteScopesDialog,
  DeleteScope,
  ScopeSelector,
  formatDeleteFamilies,
  isDeleteScope,
  toggleScopeWithRules,
} from "./ScopeSelector";

interface EditKeyDialogProps {
  apiKey: ApiKeyDto | null;
  onClose: () => void;
  onSaved: (updated: ApiKeyDto) => void;
  /** The key was revoked or removed elsewhere: let the parent refresh its table. */
  onStale?: (key: ApiKeyDto, reason: "revoked" | "missing") => void;
}

interface ErrorState {
  message: string;
  retryable: boolean;
}

export function EditKeyDialog({ apiKey, onClose, onSaved, onStale }: EditKeyDialogProps) {
  const router = useRouter();
  const [scopes, setScopes] = useState<Scope[]>(() => apiKey?.scopes ?? []);
  const [saving, setSaving] = useState(false);
  const [showSpinner, setShowSpinner] = useState(false);
  const [slow, setSlow] = useState(false);
  const [error, setError] = useState<ErrorState | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const spinnerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const slowTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (spinnerTimerRef.current) clearTimeout(spinnerTimerRef.current);
      if (slowTimerRef.current) clearTimeout(slowTimerRef.current);
    };
  }, []);

  if (!apiKey) return null;

  const currentKey = apiKey;
  const hasExistingDelete = currentKey.scopes.some((s) => isDeleteScope(s));

  const newlyEnabledDeletes: DeleteScope[] = scopes.filter(
    (s): s is DeleteScope => isDeleteScope(s) && !currentKey.scopes.includes(s)
  );

  function clearTimers() {
    if (spinnerTimerRef.current) {
      clearTimeout(spinnerTimerRef.current);
      spinnerTimerRef.current = null;
    }
    if (slowTimerRef.current) {
      clearTimeout(slowTimerRef.current);
      slowTimerRef.current = null;
    }
  }

  function handleToggleScope(scope: Scope) {
    setError(null);
    setScopes((prev) => toggleScopeWithRules(prev, scope));
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (scopes.length === 0) {
      setError({ message: "Select at least one scope.", retryable: false });
      return;
    }

    if (newlyEnabledDeletes.length > 0) {
      setConfirmDeleteOpen(true);
      return;
    }

    void submitPatch();
  }

  async function submitPatch() {
    setError(null);
    setSaving(true);
    setShowSpinner(false);
    setSlow(false);

    spinnerTimerRef.current = setTimeout(() => setShowSpinner(true), 300);
    slowTimerRef.current = setTimeout(() => setSlow(true), 4000);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15_000);

    try {
      const res = await fetch(`/api/keys/${currentKey.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scopes }),
        signal: controller.signal,
      });

      if (res.status === 401) {
        router.push("/login?expired=1&next=/settings");
        return;
      }

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        setConfirmDeleteOpen(false);
        if (res.status === 400) {
          setError({
            message: "Select at least one valid permission and try again.",
            retryable: true,
          });
        } else if (res.status === 404) {
          setError({
            message: "This key no longer exists. The list has been refreshed.",
            retryable: false,
          });
          onStale?.(currentKey, "missing");
        } else if (res.status === 409 && data?.details?.reason === "revoked") {
          setError({
            message: "This API key has been revoked and can't be edited. The list has been refreshed.",
            retryable: false,
          });
          onStale?.(currentKey, "revoked");
        } else if (res.status >= 500) {
          setError({
            message: "Something went wrong on our side. Try again.",
            retryable: true,
          });
        } else {
          setError({
            message: "Couldn't update permissions. Try again.",
            retryable: true,
          });
        }
        return;
      }

      onSaved(data as ApiKeyDto);
      showToast("Permissions updated. They apply on the agent's next call.");
      setConfirmDeleteOpen(false);
      onClose();
    } catch (err: unknown) {
      setConfirmDeleteOpen(false);
      if (err instanceof DOMException && err.name === "AbortError") {
        setError({
          message: "That took too long. Try again.",
          retryable: true,
        });
      } else {
        setError({
          message: "Couldn't reach the server. Check your connection and try again.",
          retryable: true,
        });
      }
    } finally {
      clearTimeout(timeoutId);
      clearTimers();
      setSaving(false);
      setShowSpinner(false);
      setSlow(false);
    }
  }

  const busyLabel = slow ? "Still working…" : "Saving…";

  return (
    <>
      <Dialog
        open={!confirmDeleteOpen}
        onOpenChange={(isOpen) => {
          if (!isOpen && !saving) {
            onClose();
          }
        }}
      >
        <DialogContent>
          <form onSubmit={handleSubmit}>
            <div className="flex items-center gap-2 pr-6">
              <DialogTitle className="text-xl font-bold text-ink truncate">
                Edit permissions · {currentKey.name}
              </DialogTitle>
            </div>
            <DialogDescription className="text-sm text-ink-3 mt-1 mb-4">
              <span className="font-mono text-xs text-ink-2 mr-1.5">
                {currentKey.prefix}…
              </span>
              Changes apply on {currentKey.name}&apos;s next call. The key itself doesn&apos;t change.
            </DialogDescription>

            {error && (
              <div
                role="alert"
                className="banner banner-danger mb-4 text-xs py-2 px-3"
              >
                <AlertTriangle className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
                <span className="grow">{error.message}</span>
                {error.retryable && (
                  <button
                    type="button"
                    onClick={() => void submitPatch()}
                    disabled={saving}
                    className="btn btn-secondary btn-sm flex-shrink-0"
                  >
                    Retry
                  </button>
                )}
              </div>
            )}

            <ScopeSelector
              scopes={scopes}
              onToggle={handleToggleScope}
              defaultDeleteExpanded={hasExistingDelete}
              disabled={saving}
            />

            <div className="dialog-foot flex justify-end gap-2 pt-4 border-t border-[var(--line)]">
              <button
                type="button"
                onClick={onClose}
                disabled={saving}
                className="btn btn-ghost min-h-[44px] sm:min-h-0"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className={`btn btn-primary min-h-[44px] sm:min-h-0 min-w-[140px] justify-center ${
                  saving ? "busy" : ""
                }`}
              >
                {saving && showSpinner ? (
                  <Loader2 className="w-4 h-4 spin" aria-hidden="true" />
                ) : (
                  <Shield className="w-4 h-4" aria-hidden="true" />
                )}
                {saving ? busyLabel : "Save permissions"}
              </button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDeleteScopesDialog
        open={confirmDeleteOpen}
        keyName={currentKey.name}
        scopes={newlyEnabledDeletes}
        confirmLabel="Allow & save"
        busy={saving}
        showSpinner={showSpinner}
        busyLabel={busyLabel}
        onCancel={() => setConfirmDeleteOpen(false)}
        onConfirm={() => void submitPatch()}
      />
    </>
  );
}
