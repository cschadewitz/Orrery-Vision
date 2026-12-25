/** Messages between the glasses Plugin and the bridge. Version 1. */

import type { MootSnapshot } from "./moot/protocol.js";

export const BRIDGE_PROTOCOL = 1;

export type InputKind = "decision" | "permission" | "question";

export type CheckStatus = "passing" | "failing" | "pending" | "unknown";

export interface GateOptionView {
  id: string;
  label: string;
  consequence?: string;
  destructive?: boolean;
}

/**
 * Live permission identity copied from Orrery `inputs.list`.
 * The glasses never send this. The bridge copies it onto `inputs.answer`.
 */
export interface LiveTarget {
  instanceId: string;
  sessionId: string;
  turnId: string;
  invocationId: string;
  runId: string;
  stepRunId: string;
  requestId: string;
}

export interface OrreryInboxItem {
  kind: "orrery";
  id: string;
  runId: string;
  runName: string;
  inputKind: InputKind;
  question: string;
  /** One-time options only. Standing "always" choices are removed before this list. */
  options: GateOptionView[];
  /** True when the gate has no options and wants free text. */
  freeText: boolean;
  /**
   * False when the glasses must not answer: free text, an expired live ask,
   * or a permission whose only choices were standing grants.
   */
  answerable: boolean;
  blockedReason?: string;
  waitingMs: number;
  agentLabel?: string;
  liveState?: string;
}

export interface PullRequestItem {
  kind: "github";
  id: string;
  repo: string;
  number: number;
  title: string;
  url: string;
  ci: CheckStatus;
  /** Named checks, failing ones first. Absent when the bridge did not read them. */
  checks?: PullCheck[];
  updatedAt: string;
}

export interface PullCheck {
  name: string;
  status: CheckStatus;
  tookMs?: number;
}

export type InboxItem = OrreryInboxItem | PullRequestItem;

export interface SourceHealth {
  ok: boolean;
  error?: string;
}

export interface InboxSnapshot {
  asOf: string;
  /** Open Orrery inputs, including ones the glasses cannot answer. GitHub PRs are not counted. */
  waiting: number;
  items: InboxItem[];
  orrery: SourceHealth;
  github: SourceHealth;
}

export interface RunProgressItem {
  id: string;
  name: string;
  /** Orrery display status: running, waiting, blocked, held, stale, and so on. */
  phase: string;
  elapsedMs: number;
  waitingOn?: string;
  agentId?: string;
  /** The workflow's steps in order. Absent when Orrery did not give them. */
  steps?: StepMark[];
}

export type StepState = "done" | "running" | "asking" | "failed" | "held" | "ended" | "todo";

export interface StepMark {
  id: string;
  label: string;
  state: StepState;
  durationMs?: number;
  /** Set when the step has run more than once. */
  tries?: number;
  /** What a gate settled on. */
  choice?: string;
  agentId?: string;
}

export interface RunsSnapshot {
  asOf: string;
  runs: RunProgressItem[];
  ok: boolean;
  error?: string;
}

export interface AnswerRequest {
  requestId: string;
  runId: string;
  optionId: string;
}

export interface AnswerResponse {
  ok: boolean;
  answer?: string;
  /** "started" means resume was kicked off and did not fail immediately. */
  resume?: "started" | "finished";
  error?: string;
  resumeError?: string;
}

export type BridgeServerMessage =
  | { type: "hello"; protocol: number }
  | { type: "inbox"; snapshot: InboxSnapshot }
  | { type: "runs"; snapshot: RunsSnapshot }
  | { type: "moot"; snapshot: MootSnapshot };

export type BridgeClientMessage = { type: "auth"; token: string } | { type: "refresh" };
