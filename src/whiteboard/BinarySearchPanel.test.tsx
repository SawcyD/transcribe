import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FlowLabTrace } from "../lib/native";
import { BinarySearchPanel, type Frame } from "./BinarySearchPanel";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function setup(trace: FlowLabTrace = { states: [], result: null, error: null }, initial = {}) {
  const frames: Frame[] = [];
  const props = { initial, draw: vi.fn((frame: Frame) => frames.push(frame)), trace: vi.fn(() => Promise.resolve(trace)), onClose: vi.fn() };
  render(<BinarySearchPanel {...props} />);
  return { props, frames, last: () => frames[frames.length - 1] };
}

describe("BinarySearchPanel", () => {
  it("steps through the worked example from the mockup", () => {
    const { last } = setup();
    expect(screen.getByText("Step 1 of 2")).toBeInTheDocument();
    const trace = screen.getByRole("list", { name: "Trace" });
    expect(within(trace).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["112 < 23 → low = 4", "223 = 23 → return 5"]);
    expect(last().step).toMatchObject({ low: 0, high: 6, mid: 3 });
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Step 2 of 2")).toBeInTheDocument();
    expect(last().step?.result).toBe(5);
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    expect(screen.getByText("Step 1 of 2")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(screen.getByText("Step 1 of 2")).toBeInTheDocument();
  });

  it("plays and pauses", () => {
    vi.useFakeTimers();
    setup();
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    expect(screen.getByRole("button", { name: "Pause" })).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(1300));
    expect(screen.getByText("Step 2 of 2")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Play" })).toBeInTheDocument();
  });

  it("lets the learner change the array and target, and explains bad input", () => {
    const { last } = setup();
    const array = screen.getByRole("textbox", { name: "Array" });
    fireEvent.change(array, { target: { value: "[2, 5, 8, 12, 16, 23, 38]" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Target" }), { target: { value: "40" } });
    expect(screen.getByText("Step 1 of 3")).toBeInTheDocument();
    expect(last().nums).toEqual([2, 5, 8, 12, 16, 23, 38]);
    fireEvent.change(array, { target: { value: "3, 1, 2" } });
    expect(screen.getByRole("alert")).toHaveTextContent("Binary search needs a sorted list: 1 comes after 3.");
  });

  it("replays the learner's code and marks where it differs", async () => {
    const buggy = { states: [{ low: 0, high: 6, mid: 3 }, { low: 3, high: 6, mid: 4 }, { low: 4, high: 6, mid: 5 }], result: 5, error: null };
    const { props, last } = setup(buggy);
    await act(async () => fireEvent.click(screen.getByRole("tab", { name: "My code replay" })));
    expect(props.trace).toHaveBeenCalledWith([2, 5, 8, 12, 16, 23, 38], 23);
    expect(screen.getByText("Step 1 of 3")).toBeInTheDocument();
    const differs = screen.getByRole("status");
    expect(differs).toHaveTextContent("Differs at step 2: your code has low = 3, mid = 4 · worked example has low = 4, mid = 5");
    expect(last().mode).toBe("replay");
    expect(last().divergence).toBe(1);
  });

  it("shows a clear error when the run can't be replayed", async () => {
    setup({ states: [], result: null, error: "search.py has no binary_search function" });
    await act(async () => fireEvent.click(screen.getByRole("tab", { name: "My code replay" })));
    expect(screen.getByRole("alert")).toHaveTextContent("search.py has no binary_search function");
  });
});
