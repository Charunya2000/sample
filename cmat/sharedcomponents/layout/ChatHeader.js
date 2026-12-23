"use client";

/** Header above the chat: agent title, model picker, intake-rules and reader toggles. */

import { ArrowLeft, BookOpenCheck, SlidersHorizontal } from "lucide-react";
import { AGENT_CONFIG } from "../../components/agents.js";
import { DEFAULT_INTAKE_RULE_CONFIG, normalizeIntakeRuleConfig } from "../../components/intake/ruleConfig.js";
import { SegmentedControl } from "../../components/common/AppleMotionPrimitives.js";

export default function ChatHeader({
  agentKey,
  manuscriptOpen,
  onToggleManuscript,
  hasFiles,
  scoreModelProvider,
  onScoreModelChange,
  intakeRuleConfig,
  onOpenIntakeRules,
}) {
  const cfg = AGENT_CONFIG[agentKey];
  const AgentIcon = cfg.Icon;
  const showScoringModelSwitch = agentKey === "score";
  const showIntakeRulesButton = agentKey === "intake";
  const showManuscriptToggle = agentKey === "qa" && (hasFiles || manuscriptOpen);
  const hasRuleEdits =
    JSON.stringify(normalizeIntakeRuleConfig(intakeRuleConfig || {})) !==
    JSON.stringify(DEFAULT_INTAKE_RULE_CONFIG);

  return (
    <div className="kp-chat-header">
      <div className="kp-chat-agent">
        <div className="kp-chat-agent-icon">
          <AgentIcon size={17} strokeWidth={1.9} />
        </div>
        <div>
          <div className="kp-chat-agent-name">{cfg.name}</div>
          <div className="kp-chat-agent-sub">{cfg.subtitle}</div>
        </div>
      </div>

      <div className="kp-chat-header-actions">
        {showIntakeRulesButton && (
          <button type="button" className="kp-rules-btn" onClick={() => onOpenIntakeRules?.()}>
            <SlidersHorizontal size={13} strokeWidth={1.9} />
            <span>Rules</span>
            {hasRuleEdits ? <span className="kp-rules-btn-badge">Edited</span> : null}
          </button>
        )}

        {showScoringModelSwitch && (
          <SegmentedControl
            id="score-model"
            size="sm"
            value={scoreModelProvider || "gpt"}
            onChange={onScoreModelChange}
            options={[
              { value: "gpt", label: "GPT", title: "Azure OpenAI GPT" },
              { value: "anthropic", label: "Sonnet", title: "Azure Anthropic Claude Sonnet" },
            ]}
          />
        )}

        {showManuscriptToggle && (
          <button
            type="button"
            className={`kp-manuscript-btn${manuscriptOpen ? " active" : ""}`}
            onClick={onToggleManuscript}
            aria-pressed={manuscriptOpen}
          >
            {manuscriptOpen ? (
              <>
                <ArrowLeft size={13} strokeWidth={2} />
                <span>Back to chat</span>
              </>
            ) : (
              <>
                <BookOpenCheck size={13} strokeWidth={1.9} />
                <span>Open manuscript review</span>
              </>
            )}
          </button>
        )}
      </div>
    </div>
  );
}
