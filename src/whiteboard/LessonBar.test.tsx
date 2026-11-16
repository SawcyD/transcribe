import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LessonBar } from "./LessonBar";
import { threeSteps } from "./lessonRunner.test";

afterEach(cleanup);

describe("LessonBar", () => {
  it("shows the step and moves through the lesson", () => {
    const onMove = vi.fn();
    render(<LessonBar lesson={{ plan: threeSteps, at: 2, paused: false }} onMove={onMove} />);
    const bar = screen.getByRole("region", { name: "Lesson" });
    expect(bar).toHaveTextContent("Trees");
    expect(bar).toHaveTextContent("Step 2 of 3");
    expect(bar).toHaveTextContent("B");
    fireEvent.click(within(bar).getByRole("button", { name: "Next" }));
    expect(onMove).toHaveBeenCalledWith({ type: "next" });
    fireEvent.click(within(bar).getByRole("button", { name: "Previous" }));
    expect(onMove).toHaveBeenCalledWith({ type: "previous" });
    fireEvent.click(within(bar).getByRole("button", { name: "Pause" }));
    expect(onMove).toHaveBeenCalledWith({ type: "pause" });
  });

  it("disables Previous on the first step and Next on the last, and offers Resume when paused", () => {
    const onMove = vi.fn();
    const { rerender } = render(<LessonBar lesson={{ plan: threeSteps, at: 1, paused: false }} onMove={onMove} />);
    expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();
    rerender(<LessonBar lesson={{ plan: threeSteps, at: 3, paused: false }} onMove={onMove} />);
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
    rerender(<LessonBar lesson={{ plan: threeSteps, at: 2, paused: true }} onMove={onMove} />);
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    expect(onMove).toHaveBeenCalledWith({ type: "unpause" });
  });
});
