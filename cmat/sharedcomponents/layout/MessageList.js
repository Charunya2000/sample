"use client";

/** Chat transcript: message bubbles, live reasoning stream and typing indicator. */

import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { AlertTriangle, ArrowUpRight, FileText } from "lucide-react";
import { APPLE_BLUR_TRANSITION, ReasoningReceipt } from "../../components/common/AppleMotionPrimitives.js";
import { getMarketOptions } from "../../components/intake/rulesEngine.js";
import { AGENT_CONFIG } from "../../components/agents.js";
import { CriterionGapsRenderer, extractCriterionGapsFromMarkdown, extractScoringDeepDiveFromMarkdown, ScoringDeepDivePanel, stripCriterionGapsDataComment, stripScoringDeepDiveDataComment } from "../../components/scoring/ScoringPanels.js";
import { FormattedLine, isTableRow, isTableSeparator, MarkdownTable } from "../../components/common/MarkdownPrimitives.js";
import { MessageActions } from "../../components/common/ChatResultCards.js";
import GreetingCard from "./GreetingCard.js";

// FormattedLine lives in MarkdownPrimitives because the shared table renderer (QA reader, score cards) uses it too.
export { FormattedLine };

export const THINKING_STEPS_BY_AGENT = {
  intake: [
    "Unpacking uploaded packet & embedded files",
    "Extracting client, market & scope fields",
    "Evaluating deterministic complexity & PTO rules",
    "Composing Proposal Consultant recommendation",
  ],
  qa: [
    "Parsing question & response structure",
    "Checking Kaiser Permanente style & terminology",
    "Running deterministic compliance guardrails",
    "Preparing review findings",
  ],
  score: [
    "Mapping document sections & Q/A items",
    "Matching evaluation criteria & weights",
    "Verifying verbatim proposal evidence quotes",
    "Computing deterministic match scorecard",
  ],
};

export function ThinkingStream({ agentKey = "score", compact = false, snippets = [], reasoning = "" }) {
  const steps = THINKING_STEPS_BY_AGENT[agentKey] || THINKING_STEPS_BY_AGENT.score;
  const [elapsedMs, setElapsedMs] = useState(100);

  useEffect(() => {
    const started = performance.now();
    const timer = setInterval(() => {
      setElapsedMs(Math.round(performance.now() - started));
    }, 100);
    return () => clearInterval(timer);
  }, []);

  const visibleCount = Math.max(1, Math.min(steps.length, 1 + Math.floor(elapsedMs / 1200)));
  const liveSnippets = (Array.isArray(snippets) ? snippets : []).slice(-3);

  return (
    <div className={compact ? "kp-thinking compact" : "kp-thinking"}>
      <ReasoningReceipt
        steps={steps.slice(0, visibleCount)}
        snippets={liveSnippets}
        elapsedMs={elapsedMs}
        reasoning={reasoning}
        isLive
      />
    </div>
  );
}

export function TypingIndicator({ agentKey = "score", thinkingSnippets = [], reasoning = "" }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8, filter: "blur(4px)" }}
      animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
      transition={{ duration: 0.22 }}
      className="kp-msg assistant"
    >
      <div className="kp-msg-content">
        <ThinkingStream agentKey={agentKey} snippets={thinkingSnippets} reasoning={reasoning} />
      </div>
    </motion.div>
  );
}

export const isClassificationDetailPrompt = (text = "") =>
  text.includes("I need a little more classification detail") && text.includes("Missing or weak fields:");

function extractSuggestedPrompts(text = "") {
  const marker = "**Suggested next prompts**";
  const idx = text.indexOf(marker);
  if (idx < 0) return { body: text, prompts: [] };
  const body = text.slice(0, idx).trimEnd();
  const promptText = text.slice(idx + marker.length);
  const prompts = promptText
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("- "))
    .map((line) => line.slice(2).trim())
    .filter(Boolean);
  return { body, prompts };
}

function parseClassificationBody(body = "") {
  const missingMatch = body.match(/Missing or weak fields:\n([\s\S]*?)\n\n\*\*Detected so far\*\*/);
  const detectedMatch = body.match(/\*\*Detected so far\*\*\n([\s\S]*?)(?:\n\nPlease provide|$)/);
  const missingFields = (missingMatch?.[1] || "")
    .split("\n")
    .map((line) => line.replace(/^-\s+/, "").replace(/\*\*/g, "").trim())
    .filter(Boolean);
  const detectedFields = (detectedMatch?.[1] || "")
    .split("\n")
    .map((line) => line.replace(/^-\s+/, "").replace(/\*\*/g, "").trim())
    .filter(Boolean)
    .map((line) => {
      const [label, ...value] = line.split(":");
      return { label: label?.trim(), value: value.join(":").trim() || "Not detected" };
    })
    .filter((field) => field.label);
  return { missingFields, detectedFields };
}

const CLASSIFICATION_FIELD_OPTIONS = [
  { match: /market|location/i, prompt: "Update market region to", get options() { return getMarketOptions(); } },
  { match: /business/i, prompt: "Update business line to", options: ["Large Group", "National Accounts", "Small Group"] },
  { match: /opportunity/i, prompt: "Update opportunity type to", options: ["Renewal", "New business"] },
  { match: /request/i, prompt: "Update request type to", options: ["RFP", "RFR", "RFI"] },
  { match: /product|funding/i, prompt: "Update product/funding type to", options: ["Fully insured medical", "Self-funded medical"] },
];

const classificationOptionsFor = (fieldLabel = "") =>
  CLASSIFICATION_FIELD_OPTIONS.find((entry) => entry.match.test(fieldLabel)) || null;

function ClassificationPromptCard({ body, prompts, hasFile, onPromptClick }) {
  const { missingFields, detectedFields } = parseClassificationBody(body);
  const sortedPrompts = [...prompts].sort((a, b) => {
    const aProceed = /proceed with available information/i.test(a);
    const bProceed = /proceed with available information/i.test(b);
    return Number(aProceed) - Number(bProceed);
  });
  return (
    <div className="kp-classification-card">
      <div className="kp-classification-header">
        <div className="kp-classification-icon">
          <AlertTriangle size={16} strokeWidth={2} />
        </div>
        <div>
          <div className="kp-classification-title">Additional classification context recommended</div>
          <div className="kp-classification-note">
            Confirm or update any missing fields below for higher-confidence consultant routing, or continue with the detected packet fields.
          </div>
        </div>
      </div>
      <div className="kp-classification-columns">
        <div className="kp-classification-section missing">
          <div className="kp-classification-section-title">Missing / Weak · pick an answer</div>
          {missingFields.map((field) => {
            const choice = classificationOptionsFor(field);
            return (
              <div key={field} className="kp-classification-missing">
                <div className="kp-classification-field">
                  <AlertTriangle size={12.5} strokeWidth={2} className="kp-classification-warn-icon" />
                  <span className="kp-classification-field-label">{field}</span>
                </div>
                {choice && (
                  <div className="kp-option-chips" role="group" aria-label={`Choose ${field}`}>
                    {choice.options.map((option) => (
                      <button
                        key={option}
                        type="button"
                        className="kp-option-chip"
                        disabled={!hasFile}
                        onClick={() => hasFile && onPromptClick?.(`${choice.prompt} ${option}`)}
                      >
                        {option}
                      </button>
                    ))}
                    <button
                      type="button"
                      className="kp-option-chip other"
                      disabled={!hasFile}
                      onClick={() => hasFile && onPromptClick?.(`${choice.prompt} [value]`)}
                    >
                      Other…
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <div className="kp-classification-section">
          <div className="kp-classification-section-title">Detected So Far</div>
          {detectedFields.map((field) => (
            <div key={field.label} className="kp-classification-field">
              <span className="kp-classification-field-label">{field.label}:</span>
              <span className="kp-classification-field-value">{field.value}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="kp-quick-prompts-label" style={{ marginTop: 2, marginBottom: 8 }}>
        Next Steps
        {!hasFile && <span className="kp-gating-badge">File needed</span>}
      </div>
      <div className="kp-suggested-prompts">
        {sortedPrompts.map((prompt) => {
          const isProceed = /proceed with available information/i.test(prompt);
          return (
            <button
              key={prompt}
              type="button"
              className={`kp-suggested-prompt-btn${isProceed ? " proceed" : ""}`}
              onClick={() => hasFile && onPromptClick?.(prompt)}
              disabled={!hasFile}
              title={!hasFile ? "Re-upload or select a session file first" : ""}
            >
              {isProceed ? "Continue with available fields" : prompt}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function MessageBubble({
  agentKey,
  message,
  onPromptClick,
  hasFile,
  isLatestAssistant = false,
  isBusy = false,
  fileBaseName = "",
  onRegenerate,
  onApproveAssignment,
  onOpenIntakeRules,
  onOpenManuscript,
  onCriterionGapClick,
  onOpenWeakQuestionsModal,
}) {
  const isUser = message.role === "user";
  const canAct = hasFile && !isBusy;

  const renderResultCard = (text) =>
    AGENT_CONFIG[agentKey]?.renderResultCard?.(text, {
      message,
      canAct,
      hasFile,
      onPromptClick,
      onApproveAssignment,
      onOpenIntakeRules,
      onOpenManuscript,
      onOpenWeakQuestionsModal,
    }) ?? null;

  const renderContent = (text) => {
    const criterionGaps = extractCriterionGapsFromMarkdown(text);
    const scoringDeepDive = extractScoringDeepDiveFromMarkdown(text);
    const cleanText = stripScoringDeepDiveDataComment(stripCriterionGapsDataComment(text));

    const { body, prompts } = extractSuggestedPrompts(cleanText);
    if (isClassificationDetailPrompt(body)) {
      return <ClassificationPromptCard body={body} prompts={prompts} hasFile={hasFile} onPromptClick={onPromptClick} />;
    }

    const resultCard = renderResultCard(text);
    const lines = body.split("\n");
    const rendered = [];
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const dropdownStartPattern = /^\[\[dropdown:(.+)\]\]$/i;
      const dropdownEndPattern = /^\[\[\/dropdown\]\]$/i;
      const dropdownMatch = line.trim().match(dropdownStartPattern);
      if (dropdownMatch) {
        const title = dropdownMatch[1].trim();
        const dropdownLines = [];
        i += 1;
        while (i < lines.length && !dropdownEndPattern.test(lines[i].trim())) {
          dropdownLines.push(lines[i]);
          i += 1;
        }
        rendered.push(
          <details key={`dd-${i}-${title}`} className="kp-dropdown-block">
            <summary className="kp-dropdown-summary"><FormattedLine text={title} /></summary>
            <div className="kp-dropdown-content">
              {dropdownLines.map((entry, idx) => {
                if (entry.startsWith("• ") || entry.startsWith("- ")) {
                  return (
                    <div key={`dd-line-${idx}`} style={{ display: "flex", gap: 7, alignItems: "flex-start", margin: "2px 0" }}>
                      <span style={{ color: "var(--kp-blue)", opacity: 0.75 }}>•</span>
                      <span><FormattedLine text={entry.slice(2)} /></span>
                    </div>
                  );
                }
                return entry.trim() === ""
                  ? <div key={`dd-space-${idx}`} style={{ height: 6 }} />
                  : <div key={`dd-text-${idx}`}><FormattedLine text={entry} /></div>;
              })}
            </div>
          </details>
        );
        continue;
      }
      if (dropdownEndPattern.test(line.trim())) continue;
      if (isTableRow(line) && isTableSeparator(lines[i + 1])) {
        const tableLines = [line, lines[i + 1]];
        i += 2;
        while (i < lines.length && isTableRow(lines[i])) {
          tableLines.push(lines[i]);
          i += 1;
        }
        i -= 1;
        rendered.push(<MarkdownTable key={`table-${i}`} lines={tableLines} />);
        continue;
      }
      if (line.trim().startsWith("```")) {
        const codeLines = [];
        i += 1;
        while (i < lines.length && !lines[i].trim().startsWith("```")) {
          codeLines.push(lines[i]);
          i += 1;
        }
        rendered.push(
          <pre key={`code-${i}`} className="kp-md-codeblock">
            <code>{codeLines.join("\n")}</code>
          </pre>
        );
        continue;
      }
      const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
      if (headingMatch) {
        const level = headingMatch[1].length;
        const cls = level === 1 ? "kp-md-h1" : level === 2 ? "kp-md-h2" : "kp-md-h3";
        rendered.push(<div key={`h-${i}`} className={cls}><FormattedLine text={headingMatch[2]} /></div>);
        continue;
      }
      if (line.startsWith("> ")) {
        rendered.push(<div key={i} className="kp-rec-context"><FormattedLine text={line.slice(2)} /></div>);
        continue;
      }
      if (line.startsWith("• ") || line.startsWith("- ")) {
        rendered.push(
          <div key={i} style={{ display: "flex", gap: 8, alignItems: "flex-start", margin: "3px 0" }}>
            <span style={{ color: "var(--kp-blue)", opacity: 0.75 }}>•</span>
            <span><FormattedLine text={line.slice(2)} /></span>
          </div>
        );
        continue;
      }
      const orderedMatch = line.match(/^\s*(\d+)[\.\)]\s+(.+)$/);
      if (orderedMatch) {
        rendered.push(
          <div key={`ol-${i}`} style={{ display: "flex", gap: 8, alignItems: "flex-start", margin: "3px 0" }}>
            <span className="apple-tabular" style={{ fontWeight: 600, color: "var(--kp-blue)", minWidth: 18 }}>{orderedMatch[1]}.</span>
            <span><FormattedLine text={orderedMatch[2]} /></span>
          </div>
        );
        continue;
      }
      if (/Document-level issues/i.test(line)) {
        rendered.push(
          <div
            key={i}
            style={{
              margin: "16px 0 8px",
              padding: "10px 14px",
              border: "1px solid var(--border)",
              borderLeft: "3px solid var(--kp-blue)",
              borderRadius: 10,
              background: "var(--surface-subtle)",
              fontSize: 13.5,
              fontWeight: 600,
            }}
          >
            <FormattedLine text={line} />
          </div>
        );
        continue;
      }
      rendered.push(line.trim() === "" ? <div key={i} style={{ height: 6 }} /> : <div key={i}><FormattedLine text={line} /></div>);
    }

    const gapsElement = criterionGaps && (
      <CriterionGapsRenderer
        gaps={criterionGaps}
        onQuestionClick={(gap, criterion) => {
          onCriterionGapClick?.(gap, criterion);
        }}
        onOpenWeakQuestionsModal={onOpenWeakQuestionsModal}
      />
    );

    const collapseBody = Boolean(resultCard) && agentKey !== "qa";

    return (
      <>
        {resultCard}
        {collapseBody ? (
          <details className="kp-fulltext">
            <summary className="kp-fulltext-summary">
              <FileText size={13} strokeWidth={1.9} />
              <span>{agentKey === "intake" ? "Full assignment brief" : "Full scoring write-up"}</span>
            </summary>
            <div className="kp-fulltext-body">{rendered}</div>
          </details>
        ) : (
          rendered
        )}
        <ScoringDeepDivePanel data={scoringDeepDive} onQuestionClick={onCriterionGapClick} />
        {gapsElement}
        {prompts.length > 0 && (
          <div className="kp-followups">
            <div className="kp-quick-prompts-label kp-followups-label">
              Suggested Follow-Ups
            </div>
            <div className="kp-suggested-prompts">
              {prompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  className="kp-suggested-prompt-btn"
                  onClick={() => hasFile && onPromptClick?.(prompt)}
                  disabled={!hasFile}
                  title={!hasFile ? "Attach a file to run this follow-up" : ""}
                >
                  <span>{prompt}</span>
                  <ArrowUpRight size={12} strokeWidth={1.9} style={{ opacity: 0.65 }} />
                </button>
              ))}
            </div>
          </div>
        )}
      </>
    );
  };

  const traceSteps = message.traceSteps || THINKING_STEPS_BY_AGENT[agentKey] || [];

  return (
    <motion.div
      initial={{ opacity: 0, y: 6, filter: "blur(3px)" }}
      animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
      transition={APPLE_BLUR_TRANSITION}
      className={`kp-msg ${isUser ? "user" : "assistant"}`}
    >
      <div className="kp-msg-content">
        {!isUser && (message.elapsedMs || message.reasoning) ? (
          <ReasoningReceipt
            steps={traceSteps}
            snippets={message.traceSnippets || []}
            elapsedMs={message.elapsedMs || message.reasoningMs || 0}
            reasoning={typeof message.reasoning === "string" ? message.reasoning : ""}
            isLive={false}
          />
        ) : null}
        <div className="kp-bubble">
          {isUser ? <div className="kp-user-text">{message.content}</div> : renderContent(message.content)}
        </div>
        {!isUser && message.content ? (
          <MessageActions
            text={message.content}
            agentKey={agentKey}
            fileBaseName={fileBaseName}
            onRegenerate={isLatestAssistant ? onRegenerate : undefined}
          />
        ) : null}
      </div>
    </motion.div>
  );
}

export default function MessageList({
  agentKey,
  messages,
  isLoading,
  isBusy = false,
  thinkingSnippets,
  thinkingReasoning = "",
  onPromptClick,
  onRunWithUpload,
  uploadedFile,
  uploadedFiles,
  onFiles,
  onAttach,
  hasFile,
  onOpenManuscript,
  onRegenerate,
  onApproveAssignment,
  onOpenIntakeRules,
  onCriterionGapClick,
  onOpenWeakQuestionsModal,
}) {
  const bottomRef = useRef(null);
  const containerRef = useRef(null);
  const visibleMessages = messages.filter((m) => !m.hidden);
  const lastVisible = visibleMessages[visibleMessages.length - 1];
  const latestAssistantId = lastVisible?.role === "assistant" ? lastVisible.id : null;
  const fileBaseName = uploadedFiles?.[0]?.name || "";

  const regenerateFrom = (assistantId) => {
    const idx = visibleMessages.findIndex((m) => m.id === assistantId);
    const prevUser = [...visibleMessages.slice(0, idx)].reverse().find((m) => m.role === "user");
    if (prevUser) onRegenerate?.(prevUser.content);
  };

  useEffect(() => {
    if (containerRef.current) {
      containerRef.current.scrollTop = 0;
    }
  }, [agentKey]);

  useEffect(() => {
    if (isLoading) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [isLoading]);

  return (
    <div className="kp-messages" ref={containerRef}>
      <div className="kp-messages-inner">
        <GreetingCard
          agentKey={agentKey}
          onPromptClick={onPromptClick}
          onRunWithUpload={onRunWithUpload}
          uploadedFile={uploadedFile}
          uploadedFiles={uploadedFiles}
          onFiles={onFiles}
          onAttach={onAttach}
          compact={visibleMessages.length > 0}
          onOpenManuscript={onOpenManuscript}
        />
        {visibleMessages.map((m, idx) => {
          const isLatestAssistant = m.id === latestAssistantId && !isBusy;
          const hasPrevUser = visibleMessages.slice(0, idx).some((x) => x.role === "user");
          return (
            <MessageBubble
              key={m.id}
              agentKey={agentKey}
              message={m}
              onPromptClick={onPromptClick}
              hasFile={hasFile}
              isLatestAssistant={isLatestAssistant}
              isBusy={isBusy}
              fileBaseName={fileBaseName}
              onRegenerate={isLatestAssistant && hasPrevUser && m.kind !== "handoff" ? () => regenerateFrom(m.id) : undefined}
              onApproveAssignment={onApproveAssignment}
              onOpenIntakeRules={onOpenIntakeRules}
              onOpenManuscript={onOpenManuscript}
              onCriterionGapClick={onCriterionGapClick}
              onOpenWeakQuestionsModal={onOpenWeakQuestionsModal}
            />
          );
        })}
        {isLoading && <TypingIndicator agentKey={agentKey} thinkingSnippets={thinkingSnippets} reasoning={thinkingReasoning} />}
        <div ref={bottomRef} />
      </div>
    </div>
  );
}
