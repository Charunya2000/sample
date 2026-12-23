"use client";

/** First assistant card for each session: agent intro, uploaded files and starter prompts. */

import { useState } from "react";
import { ArrowUpRight, Sparkles, UploadCloud } from "lucide-react";
import { motion } from "framer-motion";
import { AGENT_CONFIG } from "../../components/agents.js";
import { APPLE_BLUR_TRANSITION, FileTypeBadge, SpotlightCard } from "../../components/common/AppleMotionPrimitives.js";
import { fmtSize } from "../shared/fileHelpers.js";

export default function GreetingCard({
  agentKey,
  onPromptClick,
  onRunWithUpload,
  uploadedFile,
  uploadedFiles = [],
  onFiles,
  onAttach,
  compact = false,
  onOpenManuscript,
}) {
  const cfg = AGENT_CONFIG[agentKey];
  const g = cfg.greeting;
  const hasFile = Boolean(uploadedFile);
  const [dragOver, setDragOver] = useState(false);

  if (compact) {
    if (!hasFile) return null;
    return (
      <div className="kp-greeting-compact">
        <div className="kp-greeting-compact-left">
          <FileTypeBadge filename={uploadedFile.name} size={24} />
          <strong style={{ color: "var(--text)", fontWeight: 600 }}>{uploadedFile.name}</strong>
          {uploadedFiles.length > 1 ? (
            <span className="wb-chip neutral">+{uploadedFiles.length - 1} more</span>
          ) : (
            <span className="apple-tabular kp-greeting-compact-size">
              {fmtSize(uploadedFile.size)}
            </span>
          )}
        </div>
        {agentKey === "qa" && onOpenManuscript && (
          <button type="button" className="kp-greeting-compact-btn" onClick={onOpenManuscript}>
            <span>Open manuscript review</span>
            <ArrowUpRight size={13} />
          </button>
        )}
      </div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 10, filter: "blur(4px)" }}
      animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
      transition={APPLE_BLUR_TRANSITION}
      className="kp-hero-empty"
    >
      <div>
        <div className="kp-hero-badge">
          <Sparkles size={12} strokeWidth={2} />
          <span>{g.badge}</span>
        </div>
        <h1 className="kp-hero-title" style={{ marginTop: 10 }}>
          {hasFile ? g.headlineWithFile : g.headline}
        </h1>
        <p className="kp-hero-subtitle">
          {hasFile ? (
            <>
              <strong style={{ color: "var(--text)" }}>{uploadedFile.name}</strong>
              {uploadedFiles.length > 1
                ? ` and ${uploadedFiles.length - 1} companion ${uploadedFiles.length === 2 ? "file" : "files"} `
                : " "}
              {uploadedFiles.length > 1 ? g.bodyWithFile.replace(/^is\b/, "are") : g.bodyWithFile}
            </>
          ) : (
            g.body
          )}
        </p>
      </div>

      <div
        className={`kp-hero-dropcard${dragOver ? " dragover" : ""}`}
        onClick={onAttach}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          onFiles?.(e.dataTransfer.files);
        }}
      >
        <div className="kp-hero-drop-left">
          <div className="kp-hero-drop-icon">
            {hasFile ? (
              <FileTypeBadge filename={uploadedFile.name} size={36} />
            ) : (
              <UploadCloud size={21} strokeWidth={1.8} />
            )}
          </div>
          <div>
            <div className="kp-hero-drop-title">
              {hasFile
                ? `${uploadedFiles.length} ${uploadedFiles.length === 1 ? "file" : "files"} staged in packet`
                : cfg.uploadTitle}
            </div>
            <div className="kp-hero-drop-hint">
              {hasFile
                ? uploadedFiles.map((f) => f.name).join(" · ")
                : `${cfg.uploadHint} — or drag & drop anywhere`}
            </div>
          </div>
        </div>
        <span className="kp-hero-drop-cta">{hasFile ? "Add Files" : "Browse Files"}</span>
      </div>

      <div>
        <div className="kp-quick-prompts-label">
          {hasFile ? "Select an action to begin" : "Pick an action — I'll ask for the file, then run it"}
        </div>
        <div className="kp-action-bento-grid">
          {g.capabilities.map((cap) => {
            const CapIcon = cap.Icon;
            return (
              <SpotlightCard
                key={cap.label}
                className="kp-action-bento-item"
                onClick={() => {
                  if (hasFile) {
                    onPromptClick?.(cap.prompt);
                  } else {
                    onRunWithUpload?.(cap.prompt);
                  }
                }}
              >
                <div className="kp-action-bento-top">
                  <div className="kp-action-bento-icon">
                    <CapIcon size={16} strokeWidth={1.95} />
                  </div>
                  <ArrowUpRight size={14} strokeWidth={1.9} className="kp-action-bento-arrow" />
                </div>
                <div className="kp-action-bento-label">{cap.label}</div>
                <div className="kp-action-bento-desc">{cap.desc}</div>
              </SpotlightCard>
            );
          })}
        </div>
      </div>
    </motion.div>
  );
}
