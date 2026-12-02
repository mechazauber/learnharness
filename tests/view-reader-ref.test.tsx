/**
 * ViewReaderRef bridge regression tests. The dev SSR dispatcher
 * (react-dom-server-legacy.node.development) seals useRef wrappers, so the
 * old `useRef(null) as ViewReaderRef` pattern in Chat 500'd every session
 * under `next dev` with "Cannot add property changed, object is not
 * extensible". useViewReaderRef keeps the mutable reader in ref.current
 * (an existing writable slot) instead. See components/session-view-readers.ts.
 */
import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToString } from "react-dom/server";
import { parseHTML } from "linkedom";
const dom = parseHTML("<html><body></body></html>");
Object.assign(globalThis, { window: dom.window, document: dom.document, HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true });
import { createRoot } from "react-dom/client";
import { useViewReaderRef, type ViewReaderRef } from "../components/session-view-readers.ts";

test("dev SSR still seals raw refs, while the useViewReaderRef reader accepts current and changed", () => {
  let legacyError = "";
  function SealedProbe() {
    const reader = React.useRef<(() => number) | null>(null) as ViewReaderRef<number>;
    reader.changed = () => {};
    return null;
  }
  try { renderToString(React.createElement(SealedProbe)); } catch (error) { legacyError = (error as Error).message; }
  if (process.env.NODE_ENV === "production") assert.equal(legacyError, "", "the prod dispatcher does not seal");
  else assert.match(legacyError, /changed/, "the dev SSR dispatcher must still seal the raw ref — the hook exists to work around exactly this");

  let captured: ReturnType<typeof useViewReaderRef<number>> | undefined;
  let changedCalls = 0;
  function ReaderProbe() {
    const reader = useViewReaderRef<number>();
    reader.changed = () => { changedCalls++; };
    reader.current = () => 7;
    captured = reader;
    return null;
  }
  assert.doesNotThrow(() => { renderToString(React.createElement(ReaderProbe)); });
  assert.equal(captured?.current?.(), 7);
  captured?.changed?.();
  assert.equal(changedCalls, 1);
});

test("useViewReaderRef keeps one stable mutable reader across renders", async () => {
  const seen: object[] = [];
  let latest: ReturnType<typeof useViewReaderRef<number>> | undefined;
  let changedCalls = 0;
  function Probe({ tick }: { tick: number }) {
    const reader = useViewReaderRef<number>();
    seen.push(reader);
    reader.changed = () => { changedCalls++; };
    reader.current = () => tick;
    latest = reader;
    return null;
  }
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<Probe tick={1} />); });
    await act(async () => { root.render(<Probe tick={2} />); });
    assert.equal(seen.length, 2);
    assert.equal(seen[0], seen[1], "the reader identity must be stable across renders");
    assert.equal(latest?.current?.(), 2);
    latest?.changed?.();
    assert.equal(changedCalls, 1);
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});
