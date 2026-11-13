# Flow Lab (VS Code extension, dev)

The Flow Lab panel beside the editor for Flow Learn's built-in labs: task,
progress, tutor feedback, Hint / Check step / Submit lab, and the last test
results. Flow (the VoiceFlow app) owns the lab; this panel only talks to its
local API (127.0.0.1, a per-launch token from
`%APPDATA%\dev.voiceflow.desktop\labs\bridge.json`) and never reads or writes
files other than saving the lab's open editors before a check.

## Run it locally

1. Build it once (and after changes):

   ```bash
   pnpm --dir vscode-extension install
   pnpm --dir vscode-extension build
   ```

2. Start VoiceFlow (`pnpm tauri dev`) and start the lab: Learning window,
   **Start the binary search lab**, or say "start the binary search lab".
   Flow writes the lab to `Documents\VoiceFlow Labs\...` and opens it in VS
   Code with this extension loaded (it passes
   `--extensionDevelopmentPath=<repo>\vscode-extension`).

   To open it by hand instead:

   ```bash
   code --extensionDevelopmentPath="<repo>\vscode-extension" "<lab folder>"
   ```

   Or open `vscode-extension` in VS Code and press F5, then open the lab
   folder in the window that appears.

3. The panel opens beside the editor when the folder has a `.flowlab` file
   (or run **Flow Lab: Open**). If VoiceFlow isn't running, it says so and
   reconnects when it is.

## Test

```bash
pnpm --dir vscode-extension test
```
