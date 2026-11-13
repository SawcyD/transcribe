import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, sep } from "node:path";
import * as vscode from "vscode";
import { render, type Lab, type State } from "./view";

/** Flow's app id: its data folder holds labs/bridge.json (port and token). */
const APP_ID = "dev.voiceflow.desktop";
const OFFLINE = "Open VoiceFlow to use Flow Lab. Flow keeps your lab's progress; this panel shows it.";

function bridgeFile(): string {
  if (process.platform === "win32") return join(process.env.APPDATA ?? join(homedir(), "AppData", "Roaming"), APP_ID, "labs", "bridge.json");
  if (process.platform === "darwin") return join(homedir(), "Library", "Application Support", APP_ID, "labs", "bridge.json");
  return join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), APP_ID, "labs", "bridge.json");
}

async function bridge(): Promise<{ base: string; token: string }> {
  const { port, token } = JSON.parse(await readFile(bridgeFile(), "utf8")) as { port: number; token: string };
  return { base: `http://127.0.0.1:${port}`, token };
}

/** One call to Flow's local API. Flow decides what each action does. */
async function call(path: string, folder: string, method: "GET" | "POST" = "GET"): Promise<Lab> {
  const { base, token } = await bridge();
  const url = method === "GET" ? `${base}${path}?folder=${encodeURIComponent(folder)}` : `${base}${path}`;
  const response = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: method === "POST" ? JSON.stringify({ folder }) : undefined,
  });
  const body = (await response.json()) as { lab?: Lab; error?: string };
  if (!response.ok || !body.lab) throw new Error(body.error ?? `Flow said ${response.status}`);
  return body.lab;
}

class FlowLabPanel {
  private state: State = { kind: "offline", message: "Connecting to Flow…" };
  private stream: AbortController | null = null;
  private closed = false;

  constructor(
    private readonly panel: vscode.WebviewPanel,
    private readonly folder: string,
  ) {
    panel.onDidDispose(() => {
      this.closed = true;
      this.stream?.abort();
    });
    panel.webview.onDidReceiveMessage((message: { action?: string }) => {
      if (message.action === "hint" || message.action === "check" || message.action === "submit") void this.act(message.action);
    });
    this.show();
    void this.follow();
  }

  private show(): void {
    const nonce = randomBytes(16).toString("base64");
    this.panel.webview.html = render(this.state, nonce, this.panel.webview.cspSource);
  }

  private set(state: State): void {
    this.state = state;
    this.show();
  }

  /** Hint, Check step or Submit lab: saves the lab's open files first. */
  async act(action: "hint" | "check" | "submit"): Promise<void> {
    // One action at a time: a double-click mustn't use up two hints.
    if (this.state.kind !== "lab" || this.state.busy) return;
    const busy = { hint: "Thinking…", check: "Checking your step…", submit: "Grading your lab…" }[action];
    this.set({ ...this.state, busy, problem: undefined });
    try {
      if (action !== "hint") await saveLabFiles(this.folder);
      this.set({ kind: "lab", lab: await call(`/v1/${action}`, this.folder, "POST") });
    } catch (error) {
      this.set(this.state.kind === "lab" ? { ...this.state, busy: undefined, problem: String(error instanceof Error ? error.message : error) } : { kind: "offline", message: OFFLINE });
    }
  }

  /** Stays in sync with Flow: the lab now, then every change (Server-Sent Events). */
  private async follow(): Promise<void> {
    while (!this.closed) {
      try {
        const { base, token } = await bridge();
        this.stream = new AbortController();
        const response = await fetch(`${base}/v1/events?folder=${encodeURIComponent(this.folder)}`, { headers: { Authorization: `Bearer ${token}` }, signal: this.stream.signal });
        if (!response.ok || !response.body) throw new Error(`Flow said ${response.status}`);
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let pending = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          pending += decoder.decode(value, { stream: true });
          let end: number;
          while ((end = pending.indexOf("\n\n")) >= 0) {
            const event = pending.slice(0, end);
            pending = pending.slice(end + 2);
            const data = event.split("\n").find((line) => line.startsWith("data: "));
            if (event.startsWith("event: lab") && data) {
              const busy = this.state.kind === "lab" ? this.state.busy : undefined;
              this.set({ kind: "lab", lab: JSON.parse(data.slice(6)) as Lab, busy });
            }
          }
        }
      } catch {
        if (!this.closed) this.set({ kind: "offline", message: OFFLINE });
      }
      if (!this.closed) await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }
}

async function saveLabFiles(folder: string): Promise<void> {
  // The folder plus a separator, so a sibling "…-binary-search-2" lab doesn't match.
  const prefix = (folder.endsWith(sep) ? folder : folder + sep).toLowerCase();
  const inLab = vscode.workspace.textDocuments.filter((document) => document.isDirty && document.uri.fsPath.toLowerCase().startsWith(prefix));
  await Promise.all(inLab.map((document) => document.save()));
}

/** The open workspace folder that is a Flow lab (it has a .flowlab marker). */
async function labFolder(): Promise<string | undefined> {
  for (const folder of vscode.workspace.workspaceFolders ?? []) {
    try {
      await vscode.workspace.fs.stat(vscode.Uri.joinPath(folder.uri, ".flowlab"));
      return folder.uri.fsPath;
    } catch {
      // not a lab
    }
  }
  return undefined;
}

let current: { panel: vscode.WebviewPanel; lab: FlowLabPanel } | undefined;

async function open(): Promise<void> {
  const folder = await labFolder();
  if (!folder) {
    void vscode.window.showInformationMessage("Flow Lab: open a lab folder from Flow first (it has a .flowlab file).");
    return;
  }
  if (current) {
    current.panel.reveal(vscode.ViewColumn.Beside);
    return;
  }
  const panel = vscode.window.createWebviewPanel("flowLab", "Flow Learn", { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true }, { enableScripts: true, localResourceRoots: [], retainContextWhenHidden: true });
  current = { panel, lab: new FlowLabPanel(panel, folder) };
  panel.onDidDispose(() => (current = undefined));
}

export function activate(context: vscode.ExtensionContext): void {
  context.subscriptions.push(vscode.commands.registerCommand("flowLab.open", open));
  // Activated because the workspace has a .flowlab marker: open beside the editor.
  void open();
}

export function deactivate(): void {}
