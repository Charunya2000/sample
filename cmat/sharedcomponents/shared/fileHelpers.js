"use client";

/** Small file helpers shared by the layout components and AgentDesk. */

import { AGENT_CONFIG } from "../../components/agents.js";

export const roleBadgeMeta = (file, agentKey) => (AGENT_CONFIG[agentKey] || AGENT_CONFIG.intake).roleBadge(file);

export const fmtSize = (b) => {
  if (b < 1024) return `${b} B`;
  if (b < 1048576) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / 1048576).toFixed(1)} MB`;
};
