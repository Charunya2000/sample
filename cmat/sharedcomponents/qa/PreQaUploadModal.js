"use client";

/** Pre-QA baseline check shown before a QA review (save as baseline, link an earlier one, or skip). */

import { AnimatePresence, motion } from "framer-motion";
import { X } from "lucide-react";
import { useEscapeKey } from "../../components/common/useEscapeKey.js";
import { useFocusTrap } from "../../components/common/useFocusTrap.js";
import { APPLE_SPRING, FileTypeBadge } from "../../components/common/AppleMotionPrimitives.js";

export default function PreQaUploadModal({
  open,
  candidates = [],
  selectedRef,
  deletingRef = null,
  onSelectRef,
  onDeleteRef,
  saving,
  onConfirmPreQa,
  onUseReference,
  onSkip,
  onClose,
}) {
  useEscapeKey(open, () => { if (!saving) onClose?.(); });
  const cardRef = useFocusTrap(open);
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="apple-sheet-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="preqa-upload-title"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onClick={() => { if (!saving) onClose?.(); }}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12, filter: "blur(6px)" }}
            animate={{ opacity: 1, scale: 1, y: 0, filter: "blur(0px)" }}
            exit={{ opacity: 0, scale: 0.97, y: 8 }}
            transition={APPLE_SPRING}
            className="upqa-modal"
            ref={cardRef}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="upqa-header">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div role="heading" aria-level="2" id="preqa-upload-title" className="upqa-header-title">Pre-QA Baseline Check</div>
                <button type="button" className="apple-icon-close" disabled={saving} onClick={onClose} aria-label="Close">
                  <X size={15} />
                </button>
              </div>
              <div className="upqa-header-file">Link this draft to an earlier Pre-QA baseline or save it as a new reference.</div>
            </div>
            <div className="upqa-body">
              <div className="upqa-question">Save this document as a Pre-QA baseline for future revision comparisons?</div>
              <div className="upqa-btn-row">
                <button className="upqa-btn yes" disabled={saving} onClick={onConfirmPreQa}>Save as Pre-QA Baseline</button>
                <button className="upqa-btn cancel" disabled={saving} onClick={onSkip}>Skip</button>
              </div>

              {candidates.length > 0 ? (
                <>
                  <hr className="upqa-divider" />
                  <div className="upqa-ref-label">Or compare against an existing Pre-QA baseline:</div>
                  <div className="upqa-file-list">
                    {candidates.map(({ filename, score }) => (
                      <div
                        key={filename}
                        className={`upqa-file-option${selectedRef === filename ? " active" : ""}`}
                        role="button"
                        tabIndex={saving ? -1 : 0}
                        aria-pressed={selectedRef === filename}
                        aria-disabled={saving || undefined}
                        onClick={() => { if (!saving) onSelectRef(filename); }}
                        onKeyDown={(event) => {
                          if (event.target !== event.currentTarget || saving) return;
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            onSelectRef(filename);
                          }
                        }}
                      >
                        <FileTypeBadge filename={filename} size={28} />
                        <div className="upqa-file-main">
                          <div className="upqa-file-name">{filename}</div>
                          <div className="upqa-file-match apple-tabular">{Math.round(score * 100)}% filename match</div>
                        </div>
                        {!!onDeleteRef && (
                          <button
                            className="upqa-file-delete"
                            type="button"
                            disabled={saving || deletingRef === filename}
                            onClick={(event) => {
                              event.stopPropagation();
                              onDeleteRef(filename);
                            }}
                          >
                            {deletingRef === filename ? "Deleting…" : "Remove"}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                  <button className="upqa-select-btn" disabled={saving || !selectedRef} onClick={onUseReference}>
                    Link Selected Pre-QA Baseline
                  </button>
                </>
              ) : (
                <>
                  <hr className="upqa-divider" />
                  <div className="upqa-ref-label">No prior Pre-QA baselines matched this filename.</div>
                  <div className="upqa-no-refs">Save this upload as a baseline or skip to review immediately.</div>
                </>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
