/** Regression coverage for the generic tool trace's result resolution.
 *
 * A plugin tool may return BOTH readable prose (result.content) and a
 * structured payload (result.details). src/core/view.ts assigns
 * part.output = result.details, so resolving part.output first made the
 * prose unreachable and ToolCallCard fell through to JSON.stringify — the
 * learner saw a raw JSON dump instead of the tool's own verification text.
 * These tests pin the prose-first precedence. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { toolFallbackPart } from "../components/plugin-renderers.tsx";
import type { LhViewPart } from "../src/core/index.ts";

type Content = { type: "text"; text: string }[];

function part(result: { content: Content; details?: unknown }, overrides: Partial<LhViewPart> = {}): LhViewPart {
	return {
		type: "tool-strudel_play",
		state: "output-available",
		toolCallId: "call_1",
		// Mirrors src/core/view.ts:125 — details land on part.output.
		output: result.details,
		result: { content: result.content, details: result.details, isError: false },
		...overrides,
	} as LhViewPart;
}

describe("toolFallbackPart result precedence", () => {
	it("presents the tool's prose instead of the structured details", () => {
		const resolved = toolFallbackPart(part({
			content: [{ type: "text", text: "Verified: peak 46 (audible)." }],
			details: { played: true, peak: 46, freq: 440 },
		}));
		assert.equal(resolved.output, "Verified: peak 46 (audible).");
	});

	it("never renders a JSON dump when prose and details are both present", () => {
		const resolved = toolFallbackPart(part({
			content: [{ type: "text", text: "Level: peak 46." }],
			details: { played: true, peak: 46, freqs: [440] },
		})) as { output?: unknown };
		assert.equal(typeof resolved.output, "string");
		assert.ok(!String(resolved.output).includes("\"played\""), "output must not be a JSON dump");
	});

	it("joins every text block of a multi-block result", () => {
		const resolved = toolFallbackPart(part({
			content: [{ type: "text", text: "first" }, { type: "text", text: "second" }],
			details: { played: true },
		}));
		assert.equal(resolved.output, "first\nsecond");
	});

	it("falls back to details when the result carries no text content", () => {
		const resolved = toolFallbackPart(part({
			content: [],
			details: { played: true, peak: 46 },
		}));
		assert.deepEqual(resolved.output, { played: true, peak: 46 });
	});

	it("keeps part.output when there is no result at all", () => {
		const resolved = toolFallbackPart({
			type: "tool-some_tool",
			state: "output-available",
			toolCallId: "call_2",
			output: "plain text from output",
		} as LhViewPart);
		assert.equal(resolved.output, "plain text from output");
	});

	it("describes image blocks rather than dropping them silently", () => {
		const resolved = toolFallbackPart({
			type: "tool-read",
			state: "output-available",
			toolCallId: "call_3",
			result: {
				content: [{ type: "image", mimeType: "image/png" } as unknown as { type: "text"; text: string }],
				isError: false,
			},
		} as LhViewPart);
		assert.match(String(resolved.output), /image\/png/);
	});

	it("leaves a running call without output", () => {
		const resolved = toolFallbackPart({
			type: "tool-slow_tool",
			state: "input-available",
			toolCallId: "call_4",
		} as LhViewPart);
		assert.equal(resolved.output, undefined);
		assert.equal(resolved.state, "input-available");
	});
});