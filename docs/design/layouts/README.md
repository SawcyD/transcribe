# VoiceFlow layout concepts

Each mockup shows the same release-planning exchange while Flow is listening. The layouts explore where navigation, voice controls, pasted context, and live transcripts sit in the Windows desktop shell.

## 01 · Conversation library

[01-conversation-library.png](01-conversation-library.png)

The sidebar starts new conversations and reopens recent Flow threads. The center column shows the live transcript with right-aligned user bubbles and plain Flow replies. The bottom pill accepts pasted context or screenshots and contains the round voice toggle, with Listening below. Dictation, past dictations in History, and Settings sit in the sidebar footer.

**Trade-off** · Resuming a conversation takes one click, while other workflows get less space in the sidebar.

## 02 · Icon rail and tool panel

[02-icon-rail.png](02-icon-rail.png)

A permanent icon rail gives access to app sections, and a collapsible Flow panel exposes Whiteboard, Planner, Notes, Jobs, and Learning Labs. The live transcript occupies the remaining canvas, with the context pill and round voice toggle anchored beneath it. Paste or use the plus button to hand Flow context, then use the nearby Listening indicator to confirm the session is active. History and Settings have fixed positions on the rail.

**Trade-off** · The tools stay close at hand, but the expanded panel takes space and rail icons need clear tooltips.

## 03 · Command palette

[03-command-palette.png](03-command-palette.png)

A top search control and Ctrl+K open a command palette with routes including Dictation, History, and Settings. Flow uses the full window with a centered transcript and the palette opens over the upper canvas. The bottom pill accepts pasted context and screenshot attachments. The round voice toggle sits beside it with Listening below.

**Trade-off** · Keyboard navigation is fast and the transcript has room, while browsing the app takes an extra action.

## 04 · Voice stage

[04-voice-stage.png](04-voice-stage.png)

A large circular voice control anchors the upper center, with a visible Listening label and rings that signal an active session. The exchange scrolls below it and a separate bottom pill accepts notes, code, and screenshots. A narrow sidebar keeps History, Settings, and the other app pages within reach.

**Trade-off** · Voice state is immediately visible, at the cost of vertical transcript space and distance between the voice and paste controls.

## 05 · Split workspace

[05-split-workspace.png](05-split-workspace.png)

A slim rail switches app pages, including History and Settings. The left pane holds the transcript and a composer with the plus button, pasted context, and live voice control. A screenshot chip shows what Flow will receive, while the right pane keeps the whiteboard visible and offers tabs for Notes and Planner. Those tools can open as floating windows when more room is needed.

**Trade-off** · The conversation and its output remain visible together, while smaller windows need a way to collapse the workspace.

## 06 · Top tabs

[06-top-tabs.png](06-top-tabs.png)

A horizontal tab row provides direct access to Flow, Home, Dictation, Transforms, Dictionary, History, and Assistant, with a Settings gear at the far edge. The centered transcript has room to breathe beneath the tabs. Its bottom pill keeps the round voice toggle next to pasted context and screenshot attachment, with Listening below.

**Trade-off** · Every primary page is discoverable, but the tab row needs overflow at narrow widths.

## 07 · Floating dock

[07-floating-dock.png](07-floating-dock.png)

A floating bottom dock switches between Flow, Dictation, Library, Workspace, and Settings, with History within Library. The centered transcript sits above a context pill that retains the round voice toggle and Listening indicator. A gap between the composer and navigation distinguishes attaching a screenshot or ending the call from switching sections.

**Trade-off** · The top and sides stay clear, while the two bottom rows reduce the height available to the transcript.

## 08 · Dashboard

[08-dashboard.png](08-dashboard.png)

The overview puts dictation readiness, word count, and recent dictations beside an expanded live Flow card. The card contains the alternating transcript, paste and screenshot pill, round voice toggle, and Listening indicator. The top bar reaches full History and Settings, and Home returns to the overview. Flow can expand to fill the window for a longer conversation.

**Trade-off** · Dictation and Flow share one entry point, but a long talk benefits from expanding the card.

## 09 · Ambient mode

[09-ambient.png](09-ambient.png)

A small lower-right strip carries Listening, a waveform, and a round end-session control during an active call. The expanded panel above it shows the latest transcript turns and a context pill for pasted material and screenshots. History and Settings stay in the top bar. Collapsing the captions leaves only the voice strip visible within the window.

**Trade-off** · It works well for short exchanges while multitasking, but longer transcripts and pasted material are harder to review in the compact panel.

## 10 · Grouped sidebar

[10-grouped-sidebar.png](10-grouped-sidebar.png)

The sidebar groups destinations under Talk, Dictate, Library, and Settings, with History in Library and voice preferences under Assistant in Talk. The main area preserves the centered transcript and right-aligned user bubbles. At the bottom, the pill handles pasted context and attachments, keeps the round voice control within reach, and shows Listening below.

**Trade-off** · The group labels clarify where features live, while the persistent sidebar uses more space than a rail or palette.

## Top three

1. **Grouped sidebar** is the strongest default. It improves navigation across the existing app while keeping the familiar voice controls and transcript placement.
2. **Split workspace** makes the strongest case for using Flow on a desktop. You can talk through a plan and see it take shape on the whiteboard without switching windows.
3. **Icon rail and tool panel** fits people who alternate between talking and working with Flow tools. Collapsing the tool panel restores transcript width without moving History or Settings.
