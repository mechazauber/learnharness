/** Boot-time custom-endpoint model refresh: no real endpoints, scratch files
 * only, the same isolation pattern as the lifecycle suite. Covers the
 * refresh's whole contract — adopt the endpoint's current list, never touch
 * pins, keep the last snapshot on failure, lose the race to a concurrent
 * connect. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { clampThinkingLevel, getSupportedThinkingLevels, type Api, type Model } from "@earendil-works/pi-ai";
import type { CustomProviderSettings } from "../src/core/settings.ts";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "lh-custom-refresh-"));
const originalEnv = process.env;
const originalFetch = globalThis.fetch;
process.env = { ...(originalEnv.NODE_TEST_CONTEXT ? { NODE_TEST_CONTEXT: originalEnv.NODE_TEST_CONTEXT } : {}), ...(originalEnv.NODE_OPTIONS ? { NODE_OPTIONS: originalEnv.NODE_OPTIONS } : {}), NODE_ENV: "test", HOME: scratch, LH_DATA_DIR: scratch, LH_AUTH_FILE: path.join(scratch, "auth.json"), LH_IGNORE_ENV_KEYS: "1" };
const { writeSettings, readSettings } = await import("../src/store/settings.ts");
await import("../src/server/keys.ts"); // installs the custom provider source
const { CUSTOM_PROVIDER } = await import("../src/core/auth-keys.ts");
const { piModels } = await import("../src/agent/models.ts");
const { authorizeFixture } = await import("./helpers/custom-provider-auth.ts");
const { refreshCustomProviderModels } = await import("../src/server/custom-provider.ts");

const base = "http://first.invalid/v1";
const settingsFile = path.join(scratch, "settings.json");
const authFile = path.join(scratch, "auth.json");
let probes: { url: string; auth: string | null }[] = [];

function stubProbe(handler: () => { status: number; body: unknown }) {
	probes = [];
	globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
		probes.push({ url: String(input), auth: new Headers(init?.headers).get("authorization") });
		const res = handler();
		return new Response(JSON.stringify(res.body), { status: res.status });
	}) as unknown as typeof fetch;
}
function fresh(authMode: "keyless" | "apiKey" = "keyless", fileKey?: string) {
	fs.writeFileSync(authFile, "{}");
	return authMode === "apiKey" ? fileKey : undefined;
}
function configure(models: unknown[], overrides?: Record<string, unknown>, manualModels?: string[], authMode: "keyless" | "apiKey" = "keyless", fileKey?: string) {
	const cp = { baseUrl: base, authMode, models, overrides, manualModels } as unknown as CustomProviderSettings;
	writeSettings({ version: 1, customProvider: authorizeFixture(cp, fresh(authMode, fileKey)) });
}
function currentModel(id: string): Model<Api> | undefined {
	return piModels().getModel(CUSTOM_PROVIDER.id, id);
}

after(() => { process.env = originalEnv; globalThis.fetch = originalFetch; fs.rmSync(scratch, { recursive: true, force: true }); });

test("adopts the endpoint's current list with its metadata, and re-syncs the provider", async () => {
	configure([{ id: "old-model" }]);
	stubProbe(() => ({
		status: 200,
		body: { data: [{ id: "qwen4-35b-a3b-iq4r", max_model_len: 200000, capabilities: { image: true, reasoning: true }, reasoning_efforts: ["none", "minimal", "low", "high", "xhigh"] }] },
	}));
	await refreshCustomProviderModels();
	assert.deepEqual(probes.map((p) => p.url), [`${base}/models`]);
	const cp = readSettings()!.customProvider!;
	assert.deepEqual(cp.models, [{ id: "qwen4-35b-a3b-iq4r", image: true, reasoning: true, reasoningEfforts: ["none", "minimal", "low", "high", "xhigh"], context: 200000 }]);
	const model = currentModel("qwen4-35b-a3b-iq4r");
	assert.ok(model, "the refreshed model is resolvable through the collection");
	assert.equal(currentModel("old-model"), undefined, "the retired model is gone");
	assert.deepEqual(getSupportedThinkingLevels(model!), ["off", "minimal", "low", "high", "xhigh"]);
	assert.equal(clampThinkingLevel(model!, "medium"), "high");
});

test("writes nothing when the snapshot already matches the endpoint", async () => {
	configure([{ id: "m", context: 4096 }]);
	const before = fs.readFileSync(settingsFile, "utf8");
	stubProbe(() => ({ status: 200, body: { data: [{ id: "m", context_length: 4096 }] } }));
	await refreshCustomProviderModels();
	assert.equal(fs.readFileSync(settingsFile, "utf8"), before, "an unchanged list is not rewritten");
});

test("a failed probe keeps the last snapshot and logs honestly", async () => {
	configure([{ id: "m" }]);
	stubProbe(() => ({ status: 503, body: { error: "unavailable" } }));
	const logged: string[] = [];
	const realError = console.error;
	console.error = ((...args: unknown[]) => { logged.push(args.map(String).join(" ")); }) as typeof console.error;
	try { await refreshCustomProviderModels(); }
	finally { console.error = realError; }
	assert.deepEqual(readSettings()!.customProvider!.models, [{ id: "m" }]);
	assert.ok(logged.some((line) => line.includes("boot model refresh") && line.includes("503")), logged.join("\n"));
});

test("pins and manual ids survive the switch — pruning stays a connect-only law", async () => {
	configure([{ id: "old" }], { old: { context: 131072 } }, ["typed-model"]);
	stubProbe(() => ({ status: 200, body: { data: [{ id: "new" }] } }));
	await refreshCustomProviderModels();
	const cp = readSettings()!.customProvider!;
	assert.deepEqual(cp.overrides, { old: { context: 131072 } }, "the refresh never prunes pins");
	assert.deepEqual(cp.models!.map((m) => m.id), ["new", "typed-model"], "the typed id stays listed beside the discovered one");
});

test("an apiKey probe carries the authorized key", async () => {
	configure([{ id: "old" }], undefined, undefined, "apiKey", "fixture-refresh-key");
	stubProbe(() => ({ status: 200, body: { data: [{ id: "new" }] } }));
	await refreshCustomProviderModels();
	assert.equal(probes[0]!.auth, "Bearer fixture-refresh-key");
	assert.deepEqual(readSettings()!.customProvider!.models!.map((m) => m.id), ["new"]);
});

test("no custom endpoint configured → no probe, no throw", async () => {
	writeSettings({ version: 1 });
	stubProbe(() => { throw new Error("must not probe"); });
	await refreshCustomProviderModels();
	assert.equal(probes.length, 0);
});

test("a connect that landed mid-probe wins; the stale refresh writes nothing", async () => {
	configure([{ id: "old" }]);
	globalThis.fetch = (async () => {
		writeSettings({ version: 1, customProvider: authorizeFixture({ baseUrl: "http://other.invalid/v1", authMode: "keyless", models: [{ id: "x" }] } as unknown as CustomProviderSettings) });
		return new Response(JSON.stringify({ data: [{ id: "new" }] }), { status: 200 });
	}) as unknown as typeof fetch;
	await refreshCustomProviderModels();
	const cp = readSettings()!.customProvider!;
	assert.equal(cp.baseUrl, "http://other.invalid/v1");
	assert.deepEqual(cp.models, [{ id: "x" }], "the concurrent record is untouched by the stale probe");
});