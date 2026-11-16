import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FlowLabView } from "../lib/native";
import { FlowLab } from "./FlowLab";

afterEach(cleanup);

function labView(overrides: Partial<FlowLabView> = {}): FlowLabView {
  return {
    id: "lab1",
    title: "Binary search",
    task: "Implement binary search on a sorted list. Return the index of target if present, otherwise -1.",
    folder: String.raw`C:\Users\me\Documents\VoiceFlow Labs\data-structures-and-algorithms\01-binary-search`,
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
        { name: "test_found_last", passed: false, message: "AssertionError: 4 != 6 : 38 is the last item, so expected index 6" },
      ],
    },
    submission: null,
    ...overrides,
  };
}

function actions(view = labView()) {
  return {
    view: vi.fn(() => Promise.resolve(view)),
    act: vi.fn((_id: string, action: string) => Promise.resolve({ ...view, feedback: `${action} done` })),
    openLab: vi.fn(() => Promise.resolve()),
    openWhiteboard: vi.fn(() => Promise.resolve()),
  };
}

describe("FlowLab", () => {
  it("shows the task, progress checklist, files, feedback and the last check", async () => {
    render(<FlowLab id="lab1" topic="t1" step={1} actions={actions()} />);
    await screen.findByText("Implement binary search on a sorted list. Return the index of target if present, otherwise -1.");
    const progress = screen.getByRole("list", { name: "Progress" });
    expect(within(progress).getAllByRole("listitem")).toHaveLength(4);
    expect(screen.getByText("3 of 4 steps")).toBeInTheDocument();
    expect(within(progress).getAllByRole("listitem")[3]).toHaveAttribute("aria-current", "step");
    expect(screen.getByRole("list", { name: "Lab files" })).toHaveTextContent("search.py");
    expect(screen.getByRole("region", { name: "Feedback" })).toHaveTextContent("move low past mid");
    const results = screen.getByRole("region", { name: "Test results" });
    expect(results).toHaveTextContent("4 passed · 1 failed");
    expect(results).toHaveTextContent("38 is the last item, so expected index 6");
  });

  it("runs Hint, Check step and Submit lab, and opens VS Code and the whiteboard", async () => {
    const spy = actions();
    render(<FlowLab id="lab1" topic="t1" step={2} visualizer actions={spy} />);
    await screen.findByText("3 of 4 steps");
    fireEvent.click(screen.getByRole("button", { name: "Check step" }));
    await waitFor(() => expect(screen.getByRole("region", { name: "Feedback" })).toHaveTextContent("check done"));
    expect(spy.act).toHaveBeenCalledWith("lab1", "check");
    fireEvent.click(screen.getByRole("button", { name: "Hint" }));
    await waitFor(() => expect(spy.act).toHaveBeenCalledWith("lab1", "hint"));
    fireEvent.click(screen.getByRole("button", { name: "Submit lab" }));
    await waitFor(() => expect(spy.act).toHaveBeenCalledWith("lab1", "submit"));
    fireEvent.click(screen.getByRole("button", { name: "Open in VS Code" }));
    expect(spy.openLab).toHaveBeenCalledWith("t1", 2);
    fireEvent.click(screen.getByRole("button", { name: "Open whiteboard" }));
    expect(spy.openWhiteboard).toHaveBeenCalled();
  });

  it("shows a submission's score, strength and next improvement", async () => {
    const submitted = labView({ submission: { at: "t2", score: 92, passed: 11, total: 12, strength: "You narrow the range from the top.", improvement: "Your search misses an edge case." } });
    render(<FlowLab id="lab1" topic="t1" step={1} actions={actions(submitted)} />);
    const result = await screen.findByRole("region", { name: "Submission" });
    expect(result).toHaveTextContent("92%");
    expect(result).toHaveTextContent("11/12 tests");
    expect(result).toHaveTextContent("You narrow the range from the top.");
    expect(result).toHaveTextContent("Your search misses an edge case.");
  });
});
