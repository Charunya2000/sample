"use client";

/** Top bar: sidebar toggle, logo, backend status, home and settings buttons. */

import { PanelLeft, Settings2 } from "lucide-react";
import KaiserLogo from "../shared/KaiserLogo.js";

export default function Topbar({ sidebarOpen, onToggleSidebar, onAvatarClick, backendHealth, onHome, showHome }) {
  const isBackendOnline = Boolean(backendHealth?.online);
  const llmReady = Boolean(backendHealth?.gptConfigured || backendHealth?.azureAnthropicConfigured);
  const topLabel = !backendHealth
    ? "Checking system…"
    : isBackendOnline
      ? (llmReady ? "AI & Parser Ready" : "Parser Ready · Local Rules")
      : "Local Rules Mode";
  const topTitle = !backendHealth
    ? "Checking backend connection…"
    : isBackendOnline
      ? `Connected to ${backendHealth.url}`
      : `Backend offline (${backendHealth.reason || "unreachable"}). Deterministic local checks remain active.`;

  return (
    <header className="kp-topbar">
      <div className="kp-brand">
        {!showHome && (
          <button
            type="button"
            className={`kp-icon-btn${sidebarOpen ? " active" : ""}`}
            onClick={onToggleSidebar}
            title={sidebarOpen ? "Hide sidebar (Ctrl+\\)" : "Show sidebar (Ctrl+\\)"}
            aria-label="Toggle sidebar"
          >
            <PanelLeft size={16} strokeWidth={1.85} />
          </button>
        )}
        <button
          type="button"
          className="kp-brand-home"
          onClick={onHome}
          title="Go to the CMAT Studio home page"
          aria-label="CMAT Studio home"
        >
          <div className="kp-logo-wrap">
            <KaiserLogo />
          </div>
          <div className="kp-brand-text">
            <span className="kp-brand-eyebrow">Kaiser Permanente</span>
            <span className="kp-brand-divider">/</span>
            <span className="kp-brand-wordmark">
              CMAT Studio
              <span className="kp-brand-wordmark-sub">RFP Proposal Intelligence</span>
            </span>
          </div>
        </button>
      </div>

      <div className="kp-topbar-right">
        <button
          type="button"
          className={`kp-status-pill${isBackendOnline ? "" : " local"}`}
          title={topTitle}
          onClick={onAvatarClick}
          style={{ cursor: "pointer" }}
        >
          <span className="kp-status-dot" />
          <span>{topLabel}</span>
        </button>
        <button
          type="button"
          className="kp-avatar"
          onClick={onAvatarClick}
          title="Workspace & system settings"
          aria-label="Workspace settings"
        >
          <Settings2 size={15} strokeWidth={1.85} />
        </button>
      </div>
    </header>
  );
}
