"use client";

import { Fragment, useId, useState } from "react";
import { DELETE_SCOPES, Scope } from "@/lib/schemas";
import { AlertTriangle, Check, ChevronDown, Loader2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/Dialog";

export type DeleteScope = (typeof DELETE_SCOPES)[number];

export const DELETE_SCOPE_LABELS: Record<DeleteScope, string> = {
  "tasks:delete": "Tasks & lists",
  "trackers:delete": "Trackers",
  "money:delete": "Money",
  "renewals:delete": "Renewals",
  "links:delete": "Quick links",
  "notes:delete": "Canvas pages",
};

export function isDeleteScope(scope: Scope): scope is DeleteScope {
  return (DELETE_SCOPES as readonly string[]).includes(scope);
}

/**
 * Formats a list of delete scopes as readable family names, e.g.:
 * ["money:delete"] → "Money"
 * ["tasks:delete", "money:delete"] → "Tasks & lists and Money"
 * ["tasks:delete", "money:delete", "renewals:delete"] → "Tasks & lists, Money, and Renewals"
 */
export function formatDeleteFamilies(scopes: DeleteScope[]): string {
  const labels = scopes.map((s) => DELETE_SCOPE_LABELS[s]);
  if (labels.length === 0) return "";
  if (labels.length === 1) return labels[0];
  if (labels.length === 2) return `${labels[0]} and ${labels[1]}`;
  return `${labels.slice(0, -1).join(", ")}, and ${labels[labels.length - 1]}`;
}

/**
 * Toggles a scope while enforcing the write→read invariant on read/write scopes.
 * Delete scopes are independent: toggling a delete scope never changes read/write,
 * and toggling read/write never changes delete.
 */
export function toggleScopeWithRules(prev: Scope[], scope: Scope): Scope[] {
  const [family, level] = scope.split(":");

  if (level === "delete") {
    return prev.includes(scope)
      ? prev.filter((s) => s !== scope)
      : [...prev, scope];
  }

  const read = `${family}:read` as Scope;
  const write = `${family}:write` as Scope;

  if (prev.includes(scope)) {
    return prev.filter((s) => s !== scope && !(level === "read" && s === write));
  }
  const next = [...prev, scope];
  if (level === "write" && !next.includes(read)) {
    next.push(read);
  }
  return next;
}

const READ_WRITE_ROWS: {
  label: string;
  readScope: Scope;
  writeScope: Scope | null;
  ariaPrefix: string;
}[] = [
  { label: "Tasks", readScope: "tasks:read", writeScope: "tasks:write", ariaPrefix: "Tasks" },
  { label: "Trackers", readScope: "trackers:read", writeScope: "trackers:write", ariaPrefix: "Trackers" },
  { label: "Money", readScope: "money:read", writeScope: "money:write", ariaPrefix: "Money" },
  { label: "Renewals", readScope: "renewals:read", writeScope: "renewals:write", ariaPrefix: "Renewals" },
  { label: "Canvas (Notes)", readScope: "notes:read", writeScope: "notes:write", ariaPrefix: "Canvas notes" },
  { label: "Quick links", readScope: "links:read", writeScope: "links:write", ariaPrefix: "Quick links" },
  { label: "Activity log", readScope: "activity:read", writeScope: null, ariaPrefix: "Activity log" },
];

interface ScopeSelectorProps {
  scopes: Scope[];
  onToggle: (scope: Scope) => void;
  defaultDeleteExpanded?: boolean;
  disabled?: boolean;
}

export function ScopeSelector({
  scopes,
  onToggle,
  defaultDeleteExpanded = false,
  disabled = false,
}: ScopeSelectorProps) {
  const [deleteExpanded, setDeleteExpanded] = useState(defaultDeleteExpanded);
  const deletePanelId = useId();
  const activeDeleteCount = scopes.filter((s) => isDeleteScope(s)).length;

  return (
    <div className="mb-4">
      <div className="text-xs font-semibold text-ink-2 mb-2 uppercase tracking-wide">
        What can it do?
      </div>
      <div className="scope-grid">
        <div>Area</div>
        <div className="c">Read</div>
        <div className="c">Write</div>

        {READ_WRITE_ROWS.map((row) => {
          const readOn = scopes.includes(row.readScope);
          const writeOn = row.writeScope ? scopes.includes(row.writeScope) : false;

          return (
            <Fragment key={row.readScope}>
              <div>{row.label}</div>
              <div className="c">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onToggle(row.readScope)}
                  role="checkbox"
                  aria-checked={readOn}
                  aria-label={`${row.ariaPrefix} read scope`}
                  className={`check ${readOn ? "on" : ""}`}
                >
                  {readOn && <Check className="w-3.5 h-3.5" aria-hidden="true" />}
                </button>
              </div>
              <div className="c">
                {row.writeScope ? (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onToggle(row.writeScope!)}
                    role="checkbox"
                    aria-checked={writeOn}
                    aria-label={`${row.ariaPrefix} write scope`}
                    className={`check ${writeOn ? "on" : ""}`}
                  >
                    {writeOn && <Check className="w-3.5 h-3.5" aria-hidden="true" />}
                  </button>
                ) : (
                  <span className="text-ink-3" aria-hidden="true">—</span>
                )}
              </div>
            </Fragment>
          );
        })}
      </div>

      {/* Opt-in delete permissions group (collapsed by default on create) */}
      <div className="mt-3 rounded-md border border-danger/50 bg-danger-soft/35 overflow-hidden">
        <button
          type="button"
          onClick={() => setDeleteExpanded((prev) => !prev)}
          aria-expanded={deleteExpanded}
          aria-controls={deletePanelId}
          className="w-full min-h-[44px] sm:min-h-[40px] px-3 py-2 flex items-center justify-between gap-2 text-left text-sm font-semibold text-danger-text hover:bg-danger-soft/65 transition-colors cursor-pointer"
        >
          <span className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-danger flex-shrink-0" aria-hidden="true" />
            <span>Allow deleting</span>
            {activeDeleteCount > 0 && (
              <span className="badge b-danger">
                {activeDeleteCount} on
              </span>
            )}
          </span>
          <ChevronDown
            className={`w-4 h-4 text-danger-text flex-shrink-0 transition-transform ${
              deleteExpanded ? "rotate-180" : ""
            }`}
            aria-hidden="true"
          />
        </button>

        {deleteExpanded && (
          <div
            id={deletePanelId}
            className="px-3 pb-3 pt-2.5 border-t border-danger/25 bg-danger-soft/25"
          >
            <p className="text-xs text-danger-text leading-relaxed mb-3">
              Deleting is permanent. Only turn this on for an assistant you trust, and only for what it really needs.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {DELETE_SCOPES.map((delScope) => {
                const checked = scopes.includes(delScope);
                const label = DELETE_SCOPE_LABELS[delScope];
                return (
                  <button
                    key={delScope}
                    type="button"
                    disabled={disabled}
                    role="checkbox"
                    aria-checked={checked}
                    aria-label={`${label} delete scope`}
                    onClick={() => onToggle(delScope)}
                    className={`flex items-center gap-2.5 min-h-[44px] sm:min-h-[36px] px-2.5 py-1.5 rounded-sm border text-left text-sm font-medium transition-colors cursor-pointer ${
                      checked
                        ? "border-danger bg-danger-soft text-danger-text"
                        : "border-danger/25 bg-surface text-ink hover:bg-danger-soft/45"
                    } ${disabled ? "opacity-60 cursor-default" : ""}`}
                  >
                    <span
                      aria-hidden="true"
                      className="check mt-0 flex-shrink-0"
                      style={
                        checked
                          ? {
                              backgroundColor: "var(--danger)",
                              borderColor: "var(--danger)",
                              color: "var(--surface)",
                            }
                          : {
                              borderColor: "var(--danger)",
                            }
                      }
                    >
                      {checked && <Check className="w-3.5 h-3.5" />}
                    </span>
                    <span className="truncate">{label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

interface ConfirmDeleteScopesDialogProps {
  open: boolean;
  keyName: string;
  scopes: DeleteScope[];
  confirmLabel: string;
  busy?: boolean;
  showSpinner?: boolean;
  busyLabel?: string;
  onCancel: () => void;
  onConfirm: () => void;
}

/** Shared confirm step before turning on one or more delete scopes (create + edit). */
export function ConfirmDeleteScopesDialog({
  open,
  keyName,
  scopes,
  confirmLabel,
  busy = false,
  showSpinner = false,
  busyLabel = "Saving…",
  onCancel,
  onConfirm,
}: ConfirmDeleteScopesDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(isOpen) => {
        if (!isOpen && !busy) onCancel();
      }}
    >
      <DialogContent>
        <div className="flex items-start gap-3 mb-2 pr-6">
          <AlertTriangle
            className="w-5 h-5 text-danger flex-shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <DialogTitle className="text-lg font-bold text-ink">
            Allow {keyName} to delete {formatDeleteFamilies(scopes)}?
          </DialogTitle>
        </div>
        <DialogDescription className="text-sm text-ink-3 mb-6">
          This can&apos;t be undone for anything it deletes.
        </DialogDescription>
        <div className="dialog-foot flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="btn btn-ghost min-h-[44px] sm:min-h-0"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className={`btn btn-danger min-h-[44px] sm:min-h-0 min-w-[128px] justify-center ${
              busy ? "busy" : ""
            }`}
          >
            {busy && showSpinner && (
              <Loader2 className="w-4 h-4 spin" aria-hidden="true" />
            )}
            {busy ? busyLabel : confirmLabel}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
