/** Private read-only bridges to the actual mounted input owners; never a second state model. */
import { useRef } from "react";
import type { QuestionData, PluginSubmissionTarget, PluginNativeQuestionViewDraft, PluginSessionViewInput } from "@/src/core";
export interface ViewReaderRef<T> { current: (() => T) | null; changed?(): void }
export interface NativeQuestionViewState {
  question: QuestionData;
  draft: Omit<PluginNativeQuestionViewDraft, "readingThinking">;
}
export type SessionInputViewReader = ViewReaderRef<PluginSessionViewInput>;
export interface SessionViewTargets {
  text: Extract<PluginSubmissionTarget, { type: "text" }>;
  answer(question: QuestionData): Extract<PluginSubmissionTarget, { type: "answer" }> | undefined;
  thinking?: Extract<PluginSubmissionTarget, { type: "thinking" }>;
  pluginQuestion?: Extract<PluginSubmissionTarget, { type: "plugin-question-answer" }>;
  pluginProblem?: Extract<PluginSubmissionTarget, { type: "plugin-problem-submission" }>;
}
// The dev SSR dispatcher seals useRef wrappers, so the mutable reader object
// lives in ref.current (a writable slot) instead of adding "changed" to the sealed wrapper.
export function useViewReaderRef<T>(): ViewReaderRef<T> {
  const ref = useRef<ViewReaderRef<T> | null>(null);
  if (ref.current === null) ref.current = { current: null, changed: undefined };
  return ref.current;
}
