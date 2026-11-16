/** The lab as Flow sends it (flowlab.rs `LabView`). */
export interface Lab {
  id: string;
  title: string;
  task: string;
  folder: string;
  files: string[];
  steps: { title: string; done: boolean }[];
  current: number | null;
  feedback: string;
  lastCheck: { at: string; passed: number; total: number; timedOut: boolean; tests: { name: string; passed: boolean; message: string }[] } | null;
  submission: { at: string; score: number; passed: number; total: number; strength: string; improvement: string } | null;
}

export type State = { kind: "lab"; lab: Lab; busy?: string; problem?: string } | { kind: "offline"; message: string };

const escape = (text: string): string =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** The panel's HTML. Everything from Flow is escaped; only the nonce'd script runs. */
export function render(state: State, nonce: string, cspSource: string): string {
  const body = state.kind === "offline" ? `<section class="card"><p>${escape(state.message)}</p></section>` : lab(state);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<style>
  body { font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-foreground); padding: 12px 14px; }
  h1 { font-size: 20px; margin: 0; } .sub { color: var(--vscode-descriptionForeground); margin: 2px 0 14px; }
  .card { border: 1px solid var(--vscode-panel-border); border-radius: 8px; padding: 10px 12px; margin-bottom: 12px; }
  .label { font-size: 11px; color: var(--vscode-descriptionForeground); text-transform: uppercase; letter-spacing: .04em; }
  h2 { font-size: 17px; margin: 2px 0 6px; } h3 { font-size: 13px; margin: 0; color: var(--vscode-textLink-foreground); }
  .row { display: flex; justify-content: space-between; align-items: baseline; }
  ol { list-style: none; padding: 0; margin: 8px 0 0; } li { display: flex; gap: 8px; padding: 5px 6px; border-radius: 6px; }
  li[aria-current="step"] { background: var(--vscode-list-hoverBackground); } .done { color: var(--vscode-testing-iconPassed); } .todo { color: var(--vscode-descriptionForeground); }
  .feedback { border-color: var(--vscode-focusBorder); background: var(--vscode-editor-inactiveSelectionBackground); } .feedback p { font-size: 14px; font-weight: 600; white-space: pre-wrap; margin: 6px 0 0; }
  .actions { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 12px; }
  button { font: inherit; padding: 6px 14px; border-radius: 6px; border: 1px solid var(--vscode-button-border, var(--vscode-panel-border)); background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); cursor: pointer; }
  button.primary { background: var(--vscode-button-background); color: var(--vscode-button-foreground); } button:disabled { opacity: .5; cursor: default; }
  .tests li { font-family: var(--vscode-editor-font-family); font-size: 12px; display: block; } .fail { color: var(--vscode-testing-iconFailed); } .pass { color: var(--vscode-testing-iconPassed); }
  code { display: block; white-space: pre-wrap; color: var(--vscode-errorForeground); margin: 2px 0 0 18px; }
  .ask { border: 1px dashed var(--vscode-panel-border); border-radius: 18px; padding: 8px 14px; color: var(--vscode-descriptionForeground); }
  .muted { color: var(--vscode-descriptionForeground); }
</style>
</head>
<body>
<h1>Flow Lab</h1>
<p class="sub">Guided, step-by-step coding practice</p>
${body}
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  document.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-action]");
    if (button && !button.disabled) vscode.postMessage({ action: button.dataset.action });
  });
</script>
</body>
</html>`;
}

function lab(state: Extract<State, { kind: "lab" }>): string {
  const { lab, busy, problem } = state;
  const done = lab.steps.filter((step) => step.done).length;
  const steps = lab.steps
    .map((step, index) => {
      const current = lab.current === index + 1 ? ' aria-current="step"' : "";
      const mark = step.done ? '<span class="done" aria-label="done">✔</span>' : '<span class="todo" aria-label="not done">○</span>';
      return `<li${current}>${mark}<span>${escape(step.title)}</span></li>`;
    })
    .join("");
  const check = lab.lastCheck
    ? `<section class="card"><div class="label">Test results</div><p>${
        lab.lastCheck.timedOut ? "Stopped: the loop never ended" : `${lab.lastCheck.passed} passed · ${lab.lastCheck.total - lab.lastCheck.passed} failed`
      }</p><ul class="tests" style="list-style:none;padding:0;margin:0">${lab.lastCheck.tests
        .map((test) => `<li><span class="${test.passed ? "pass" : "fail"}">${test.passed ? "✔" : "✖"}</span> ${escape(test.name)}${!test.passed && test.message ? `<code>${escape(test.message)}</code>` : ""}</li>`)
        .join("")}</ul></section>`
    : "";
  const submission = lab.submission
    ? `<section class="card feedback"><h3>Submitted · ${lab.submission.score}% (${lab.submission.passed}/${lab.submission.total} tests)</h3><p>Strength: ${escape(lab.submission.strength)}</p><p>Next: ${escape(
        lab.submission.improvement,
      )}</p></section>`
    : "";
  const disabled = busy ? " disabled" : "";
  return `<section class="card">
  <div class="label">Task</div>
  <h2>${escape(lab.title)}</h2>
  <p>${escape(lab.task)}</p>
</section>
${
    lab.steps.length
      ? `<section class="card">
  <div class="row"><h3>Progress</h3><span class="muted">${done} of ${lab.steps.length} steps</span></div>
  <ol>${steps}</ol>
</section>`
      : ""
  }
${lab.feedback ? `<section class="card feedback"><h3>Feedback</h3><p>${escape(lab.feedback)}</p></section>` : ""}
${submission}
${busy ? `<p class="muted">${escape(busy)}</p>` : ""}${problem ? `<p class="fail">${escape(problem)}</p>` : ""}
<div class="actions">
  <button data-action="hint"${disabled}>Hint</button>
  <button data-action="check"${disabled}>Check step</button>
  <button data-action="submit" class="primary"${disabled}>Submit lab</button>
</div>
${check}
<p class="ask">Ask Flow by voice: “check this step”, “give me a hint”, “I'm done with my lab”.</p>`;
}
