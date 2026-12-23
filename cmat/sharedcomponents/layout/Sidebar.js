"use client";

/** Left sidebar: agent cards, session history (pin/rename/reorder/delete) and the uploaded-file list. */

import { useState } from "react";
import { motion } from "framer-motion";
import { ArrowDown, ArrowUp, Home, Paperclip, Pencil, Pin, Plus, Trash2, X } from "lucide-react";
import { AGENT_CONFIG, AGENT_KEYS } from "../../components/agents.js";
import { APPLE_SPRING, FileTypeBadge } from "../../components/common/AppleMotionPrimitives.js";
import { fmtSize, roleBadgeMeta } from "../shared/fileHelpers.js";

function AgentCard({ agentKey, isActive, onClick }) {
  const cfg = AGENT_CONFIG[agentKey];
  const Icon = cfg.Icon;
  return (
    <div
      className={`kp-agent-card${isActive ? " active" : ""}`}
      style={{
        "--card-accent": cfg.color,
        "--card-dark": cfg.accentDark,
        "--card-soft": cfg.accentSoft,
        "--card-border": cfg.accentBorder,
        "--card-gradient": cfg.gradient,
      }}
      onClick={onClick}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onClick?.();
        }
      }}
    >
      {isActive && (
        <motion.div
          layoutId="active-cmat-agent-card"
          className="kp-agent-card-pill"
          transition={APPLE_SPRING}
        />
      )}
      <span className="kp-agent-step-num">{cfg.step}</span>
      <div className="kp-agent-icon-bubble">
        <Icon size={16} strokeWidth={1.95} />
      </div>
      <div className="kp-agent-info">
        <div className="kp-agent-name">{cfg.shortName}</div>
        <div className="kp-agent-desc">{cfg.desc}</div>
      </div>
    </div>
  );
}

function SessionItem({
  session,
  agentKey,
  isActive,
  onSelect,
  onDelete,
  onRename,
  onTogglePin,
  onMove,
  canMoveUp,
  canMoveDown,
  scopeIds,
}) {
  const [isEditing, setIsEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const cfg = AGENT_CONFIG[agentKey];
  const title = session.title || "New conversation";

  const beginEdit = (event) => {
    event.stopPropagation();
    setDraftTitle(title);
    setIsEditing(true);
  };

  const commitEdit = (event) => {
    event?.stopPropagation?.();
    const nextTitle = String(draftTitle || "").trim();
    onRename?.(session.id, nextTitle || "New conversation");
    setIsEditing(false);
  };

  const cancelEdit = (event) => {
    event?.stopPropagation?.();
    setIsEditing(false);
    setDraftTitle("");
  };

  return (
    <div
      className={`kp-session-item${isActive ? " active" : ""}`}
      onClick={() => onSelect(session.id)}
    >
      <div className="kp-session-dot" style={{ background: isActive ? cfg.color : "var(--border)" }} />
      <div className="kp-session-text">
        {isEditing ? (
          <input
            className="kp-session-inline-edit"
            value={draftTitle}
            autoFocus
            onClick={(event) => event.stopPropagation()}
            onChange={(event) => setDraftTitle(event.target.value)}
            onBlur={commitEdit}
            onKeyDown={(event) => {
              if (event.key === "Enter") commitEdit(event);
              if (event.key === "Escape") {
                event.stopPropagation();
                cancelEdit(event);
              }
            }}
          />
        ) : (
          <div className="kp-session-title" title={title}>{title}</div>
        )}
      </div>
      <div className="kp-session-actions">
        <button
          type="button"
          className={`kp-session-action-btn${session.pinned ? " pin-active" : ""}`}
          onClick={(event) => { event.stopPropagation(); onTogglePin?.(session.id); }}
          title={session.pinned ? "Unpin" : "Pin"}
          aria-label={session.pinned ? "Unpin session" : "Pin session"}
        >
          <Pin size={12} strokeWidth={1.9} />
        </button>
        <button
          type="button"
          className="kp-session-action-btn"
          onClick={(event) => { event.stopPropagation(); onMove?.(session.id, "up", scopeIds || []); }}
          title="Move up" aria-label="Move session up"
          disabled={!canMoveUp}
        >
          <ArrowUp size={12} strokeWidth={1.9} />
        </button>
        <button
          type="button"
          className="kp-session-action-btn"
          onClick={(event) => { event.stopPropagation(); onMove?.(session.id, "down", scopeIds || []); }}
          title="Move down" aria-label="Move session down"
          disabled={!canMoveDown}
        >
          <ArrowDown size={12} strokeWidth={1.9} />
        </button>
        <button
          type="button"
          className="kp-session-action-btn"
          onClick={beginEdit}
          title="Rename" aria-label="Rename session"
        >
          <Pencil size={12} strokeWidth={1.9} />
        </button>
      </div>
      <button
        type="button"
        className="kp-session-del"
        onClick={(e) => { e.stopPropagation(); onDelete(session.id); }}
        title="Delete conversation" aria-label="Delete conversation"
      >
        <Trash2 size={12.5} strokeWidth={1.9} />
      </button>
    </div>
  );
}

function FileList({ files, agentKey = "intake", onRemove, onToggleRole }) {
  if (files?.length ?? 0 === 0) {
    return (
      <div className="kp-no-files">
        No files yet — use the <Paperclip size={11} strokeWidth={2} aria-hidden="true" /> in the chat bar or drop files anywhere.
      </div>
    );
  }
  return (
    <>
      {files.map((f, i) => {
        const badge = roleBadgeMeta(f, agentKey);
        return (
          <motion.div
            key={f.name + i}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={APPLE_SPRING}
            className="kp-file-item"
          >
            <FileTypeBadge filename={f.name} size={28} />
            <div className="kp-file-info">
              <div className="kp-file-name" title={f.name}>{f.name}</div>
              <div className="kp-file-meta-row">
                <span className="kp-file-size apple-tabular">{fmtSize(f.size)}</span>
                {badge && (
                  <button
                    type="button"
                    className={`kp-role-badge${badge.toggleHint ? " toggleable" : ""}`}
                    onClick={() => badge.toggleHint && onToggleRole?.(i)}
                    title={badge.toggleHint || badge.label}
                    style={{ "--badge-bg": badge.bg, "--badge-fg": badge.color }}
                  >
                    {badge.label}
                  </button>
                )}
              </div>
            </div>
            <button
              type="button"
              className="kp-file-remove"
              onClick={() => onRemove(i)}
              title="Remove file"
            >
              <X size={13} strokeWidth={2} />
            </button>
          </motion.div>
        );
      })}
    </>
  );
}

export default function Sidebar({
  currentAgent,
  onSelectAgent,
  onHome,
  onNewSession,
  sessions,
  currentSessionId,
  onSelectSession,
  onDeleteSession,
  onRenameSession,
  onTogglePinSession,
  onMoveSession,
  uploadedFiles,
  onAttach,
  onRemoveFile,
  onToggleFileRole,
}) {
  const [sessionSearch, setSessionSearch] = useState("");
  const normalizedQuery = String(sessionSearch || "").trim().toLowerCase();
  const filteredSessions = (sessions ?? []).filter((session) => {
    if (!normalizedQuery) return true;
    const title = String(session.title || "New conversation").toLowerCase();
    return title.includes(normalizedQuery);
  });
  const pinnedSessions = filteredSessions.filter((session) => Boolean(session.pinned));
  const regularSessions = filteredSessions.filter((session) => !session.pinned);

  const renderSessionList = (items) => {
    const ids = items.map((session) => session.id);
    return items.map((session, index) => (
      <SessionItem
        key={session.id}
        session={session}
        agentKey={currentAgent}
        isActive={session.id === currentSessionId}
        onSelect={onSelectSession}
        onDelete={onDeleteSession}
        onRename={onRenameSession}
        onTogglePin={onTogglePinSession}
        onMove={onMoveSession}
        canMoveUp={index > 0}
        canMoveDown={index < items.length - 1}
        scopeIds={ids}
      />
    ));
  };

  return (
    <aside className="kp-sidebar">
      <div className="kp-sidebar-header">
        <div className="kp-sidebar-label" style={{ marginBottom: 0 }}>Agents</div>
        <button type="button" className="kp-sidebar-home-btn" onClick={onHome} title="Back to all agents">
          <Home size={13} strokeWidth={2} />
          <span>Home</span>
        </button>
      </div>
      <div className="kp-sidebar-scroll">
        <div className="kp-sidebar-top">
          {AGENT_KEYS.map((key) => (
            <AgentCard
              key={key}
              agentKey={key}
              isActive={currentAgent === key}
              onClick={() => onSelectAgent(key)}
            />
          ))}

          <button type="button" className="kp-new-chat-btn" onClick={onNewSession}>
            <Plus size={14} strokeWidth={2} />
            <span>New Session</span>
          </button>
        </div>

        <div className="kp-sidebar-files">
          <div className="kp-sidebar-divider" />
          <div className="kp-sidebar-label kp-sidebar-label-row">
           <span>Session Packet {(uploadedFiles?.length ?? 0) > 0 ? `(${uploadedFiles.length})` : ""}</span>
            <button
              type="button"
              className="kp-sidebar-add-btn"
              onClick={onAttach}
              title="Add files to this session"
              aria-label="Add files to this session"
            >
              <Plus size={13} strokeWidth={2.2} />
            </button>
          </div>
          <FileList
            files={uploadedFiles}
            agentKey={currentAgent}
            onRemove={onRemoveFile}
            onToggleRole={onToggleFileRole}
          />
        </div>

        <div className="kp-sessions-panel">
          <div className="kp-sidebar-divider" />
          <div className="kp-sidebar-label" style={{ padding: "0 2px" }}>
            History
          </div>
          <div className="kp-sessions-section">
            <input
              className="kp-session-search"
              value={sessionSearch}
              onChange={(event) => setSessionSearch(event.target.value)}
              placeholder="Filter sessions…"
            />
            {filteredSessions.length > 0 ? (
              <>
                {pinnedSessions.length > 0 && (
                  <>
                    <div className="kp-session-section-title">Pinned</div>
                    {renderSessionList(pinnedSessions)}
                  </>
                )}
                {regularSessions.length > 0 && (
                  <>
                    <div className="kp-session-section-title">Recent</div>
                    {renderSessionList(regularSessions)}
                  </>
                )}
              </>
            ) : (
              <div className="kp-empty-sessions">
                {(sessions?.length ?? 0) > 0 ? "No matching sessions" : "No sessions yet"}
              </div>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
}
