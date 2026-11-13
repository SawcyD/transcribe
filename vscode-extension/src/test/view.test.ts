import assert from "node:assert/strict";
import { test } from "node:test";
import { render, type Lab } from "../view";

const lab: Lab = {
  id: "lab1",
  title: "Binary search",
  task: "Implement binary search on a sorted list. Return the index of target if present, otherwise -1.",
  folder: "C:\\labs\\01-binary-search",
  files: ["README.md", "search.py", "test_visible.py"],
  steps: [
    { title: "Set low and high bounds", done: true },
    { title: "Compute mid and compare to target", done: true },
    { title: "Handle the case when mid value is too large (move high)", done: true },
    { title: "Handle the case when mid value is too small (move low)", done: false },
  ],
  current: 4,
  feedback: "When the middle value is too small, move low past mid.",
  lastCheck: {
    at: "t1",
    passed: 4,
    total: 5,
    timedOut: false,
    tests: [
      { name: "test_found_middle", passed: true, message: "" },
      { name: "test_target_absent", passed: false, message: "AssertionError: 2 != -1 : expected -1 when target is absent" },
    ],
  },
  submission: null,
};

test("shows the task, progress, feedback, actions and the last check", () => {
  const html = render({ kind: "lab", lab }, "n0nce", "vscode-resource:");
  assert.match(html, /Flow Lab/);
  assert.match(html, /3 of 4 steps/);
  assert.match(html, /When the middle value is too small, move low past mid\./);
  assert.match(html, /4 passed · 1 failed/);
  assert.match(html, /expected -1 when target is absent/);
  for (const action of ["hint", "check", "submit"]) assert.match(html, new RegExp(`data-action="${action}"`));
  assert.match(html, /aria-current="step"[^>]*>[\s\S]*move low/);
  assert.match(html, /Ask Flow by voice/);
});

test("escapes everything that came from code or tests", () => {
  const html = render({ kind: "lab", lab: { ...lab, feedback: "<img src=x onerror=alert(1)>" } }, "n0nce", "vscode-resource:");
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
});

test("only scripts with the nonce run, and nothing loads from the web", () => {
  const html = render({ kind: "lab", lab }, "n0nce", "vscode-resource:");
  assert.match(html, /Content-Security-Policy" content="default-src 'none'; style-src vscode-resource: 'unsafe-inline'; script-src 'nonce-n0nce';"/);
  assert.equal(html.match(/<script /g)?.length, 1);
  assert.match(html, /<script nonce="n0nce">/);
});

test("says what to do when Flow isn't running, and shows a submission", () => {
  assert.match(render({ kind: "offline", message: "Open VoiceFlow to use Flow Lab." }, "n", "c"), /Open VoiceFlow to use Flow Lab\./);
  const submitted = render({ kind: "lab", lab: { ...lab, submission: { at: "t", score: 92, passed: 11, total: 12, strength: "You narrow the range.", improvement: "Try a one-item list." } } }, "n", "c");
  assert.match(submitted, /92%/);
  assert.match(submitted, /You narrow the range\./);
  assert.match(submitted, /Try a one-item list\./);
});
