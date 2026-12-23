"use client";

/** Chat input bar: text box, slash commands, file attach and send/stop. */

import { useEffect, useRef, useState } from "react";
import { ArrowUp, Paperclip, X } from "lucide-react";
import { AGENT_CONFIG } from "../../components/agents.js";
import { matchSlashCommands } from "../../components/common/chatInteractions.js";
import { roleBadgeMeta } from "../shared/fileHelpers.js";
import { FileTypeBadge } from "../../components/common/AppleMotionPrimitives.js";

export default function InputBar({
  agentKey,
  isLoading,
  onSend,
  onAttach,
  onPromptClick,
  uploadedFiles = [],
  hasMessages = false,
  onRemoveFile,
  hasValidatedState = true,
  promptDraft,
  onPromptDraftConsumed,
  slashCommands = [],
}) {
  const cfg = AGENT_CONFIG[agentKey];
  const [text, setText] = useState("");
  const [slashIndex, setSlashIndex] = useState(0);
  const [slashDismissed, setSlashDismissed] = useState(false);
  const textareaRef = useRef(null);
  const hasFile = uploadedFiles.length > 0;
  const quickEnabled = hasFile && hasValidatedState;
  const slashMatches = slashDismissed ? [] : matchSlashCommands(slashCommands, text);
  const slashOpen = slashMatches.length > 0;
  const activeSlashIndex = Math.min(slashIndex, Math.max(0, slashMatches.length - 1));

  const autoResize = () => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 140) + "px";
  };

  useEffect(() => {
    if (!promptDraft?.id) return;
    onPromptDraftConsumed?.();
    setText(promptDraft.text);
    requestAnimationFrame(() => {
      autoResize();
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      const pos = promptDraft.text.length;
      el.setSelectionRange(pos, pos);
    });
  }, [promptDraft]);

  const resetText = () => {
    setText("");
    setSlashIndex(0);
    setSlashDismissed(false);
    if (textareaRef.current) textareaRef.current.style.height = "auto";
  };

  const runSlashCommand = (command) => {
    if (!command) return;
    resetText();
    command.run();
  };

  const handleSend = () => {
    const val = text.trim();
    if (!val || isLoading) return;
    const exact = val.startsWith("/") && slashCommands.find((c) => `/${c.name}` === val.toLowerCase());
    if (exact) {
      runSlashCommand(exact);
      return;
    }
    onSend(val);
    resetText();
  };

  const handleKey = (e) => {
    if (slashOpen) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const delta = e.key === "ArrowDown" ? 1 : -1;
        setSlashIndex((activeSlashIndex + delta + slashMatches.length) % slashMatches.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        runSlashCommand(slashMatches[activeSlashIndex]);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setSlashDismissed(true);
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  return (
    <div className="kp-omni-dock">
      {hasFile && !hasMessages && (
        <div className="kp-omni-quick-strip">
          {cfg.suggestions.map((s) => {
            const ChipIcon = s.Icon;
            return (
              <button
                key={s.text}
                type="button"
                className="kp-omni-chip"
                disabled={!quickEnabled || isLoading}
                onClick={() => quickEnabled && onPromptClick?.(s.text)}
                title={!hasValidatedState ? "Provide missing classification details first" : s.text}
              >
                <ChipIcon size={12.5} strokeWidth={1.9} />
                <span>{s.text}</span>
              </button>
            );
          })}
        </div>
      )}

      <div className="kp-omni-pill">
        {slashOpen && (
          <div className="kp-slash-menu" role="listbox" id={`kp-slash-${agentKey}`} aria-label="Commands">
            {slashMatches.map((c, i) => (
              <button
                key={c.name}
                type="button"
                role="option"
                id={`kp-slash-${agentKey}-${c.name}`}
                aria-selected={i === activeSlashIndex}
                className={`kp-slash-item${i === activeSlashIndex ? " active" : ""}`}
                onMouseEnter={() => setSlashIndex(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => runSlashCommand(c)}
              >
                <span className="kp-slash-name">/{c.name}</span>
                <span className="kp-slash-label">{c.label}</span>
              </button>
            ))}
          </div>
        )}
        {uploadedFiles.length > 0 && !hasMessages && (
          <div className="kp-omni-files-row">
            {uploadedFiles.map((file, idx) => {
              const badge = roleBadgeMeta(file, agentKey);
              return (
                <div key={`${file.name}-${idx}`} className="kp-omni-file-token">
                  <FileTypeBadge filename={file.name} size={18} />
                  <span>{file.name}</span>
                  {badge ? (
                    <span
                      style={{
                        fontSize: 9,
                        fontWeight: 700,
                        padding: "1px 5px",
                        borderRadius: 999,
                        background: badge.bg,
                        color: badge.color,
                      }}
                    >
                      {badge.label}
                    </span>
                  ) : null}
                  <button
                    type="button"
                    className="kp-omni-file-remove"
                    onClick={() => onRemoveFile?.(idx)}
                    title="Remove file"
                  >
                    <X size={11} strokeWidth={2.2} />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        <div className="kp-omni-input-row">
          <button
            type="button"
            className="kp-attach-btn"
            onClick={onAttach}
            title="Attach RFP or companion files" aria-label="Attach files"
          >
            <Paperclip size={16} strokeWidth={1.85} />
          </button>
          <textarea
            ref={textareaRef}
            className="kp-textarea"
            rows={1}
            placeholder={cfg.placeholder}
            value={text}
            aria-label={`Message ${cfg.name}`}
            aria-autocomplete="list"
            aria-expanded={slashOpen}
            aria-controls={slashOpen ? `kp-slash-${agentKey}` : undefined}
            aria-activedescendant={slashOpen ? `kp-slash-${agentKey}-${slashMatches[activeSlashIndex]?.name}` : undefined}
            onChange={(e) => {
              setText(e.target.value);
              setSlashIndex(0);
              setSlashDismissed(false);
              autoResize();
            }}
            onKeyDown={handleKey}
          />
          <div className="kp-input-actions">
            <button
              type="button"
              className="kp-send-btn"
              onClick={handleSend}
              disabled={isLoading || !text.trim()}
              title="Send message" aria-label="Send message"
            >
              <ArrowUp size={16} strokeWidth={2.3} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
