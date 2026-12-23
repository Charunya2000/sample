"use client";

import "./styles/agentDesk.css";
import dynamic from "next/dynamic";
import { AppDialogHost } from "./components/common/AppDialog.js";
import { ErrorBoundary } from "./components/common/ErrorBoundary.js";

const AgentDesk = dynamic(() => import("./components/AgentDesk.js"), {
  ssr: false,
  loading: () => (
    <div className="kp-studio-loading" aria-busy="true">
      Loading CMAT Studio…
    </div>
  ),
});

export default function CMATStudio() {
  return (
    <div className="cmat-studio-root">
      <ErrorBoundary title="CMAT Workspace encountered a display error">
        <AgentDesk />
        <AppDialogHost />
      </ErrorBoundary>
    </div>
  );
}
