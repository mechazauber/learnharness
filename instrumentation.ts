/** The documented per-server initialization hook: plugins, then the
 * custom endpoint's boot-time model refresh. A plugin failure must not
 * prevent access to existing learning data or teaching/practice, and a dead
 * endpoint must never delay readiness — both initialize best-effort. */
export async function register() {
	if (process.env.NEXT_RUNTIME === "nodejs") {
		const { initializePlugins } = await import("./src/server/plugins.ts");
		try { await initializePlugins(); }
		catch (error) { console.error("[plugins] Initialization failed; plugin management will report the error:", error); }
		// Fire-and-forget: refreshCustomProviderModels keeps the last snapshot
		// on failure by its own contract; awaiting would stall boot on it.
		void import("./src/server/custom-provider.ts")
			.then((module) => module.refreshCustomProviderModels())
			.catch(() => {});
	}
}
