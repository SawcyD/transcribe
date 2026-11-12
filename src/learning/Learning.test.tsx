import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { LearningStore } from "../lib/native";
import { LearningView } from "./Learning";

const scores = (points: number[]) =>
  ["Asked clarifying questions", "Worked in a logical order", "Reached a fix or sensible escalation", "Communicated clearly"].map((criterion, index) => ({
    criterion,
    points: points[index],
    note: `note ${index + 1}`,
  }));

const store: LearningStore = {
  active: "t1",
  sources: [],
  topics: [
    {
      id: "t1",
      title: "Help desk",
      goal: "Part-time help desk job",
      updated: "2026-11-12T10:00:00Z",
      steps: [
        {
          title: "Troubleshooting method",
          summary: "Six steps from CompTIA",
          sourceTitle: "CompTIA A+",
          sourceUrl: "https://www.comptia.org/a",
          attempts: [{ at: "2026-11-12T10:05:00Z", kind: "troubleshooting", scores: scores([3, 3, 2, 3]), feedback: "Strong" }],
        },
        {
          title: "DHCP and DNS",
          summary: "How a PC gets an address",
          sourceTitle: "Microsoft Learn",
          sourceUrl: "https://learn.microsoft.com/b",
          attempts: [{ at: "2026-11-12T10:20:00Z", kind: "troubleshooting", scores: scores([2, 1, 2, 2]), feedback: "Check the lease first" }],
        },
        { title: "Active Directory", summary: "Users and groups", sourceTitle: "Microsoft Learn", sourceUrl: "https://learn.microsoft.com/c", attempts: [] },
      ],
      scenario: { step: 3, kind: "troubleshooting", brief: "Caller: I'm locked out of my account", started: "2026-11-12T10:30:00Z" },
    },
    { id: "t2", title: "Data structures and algorithms", goal: "", updated: "", steps: [], scenario: null },
  ],
};

afterEach(cleanup);

describe("LearningView", () => {
  it("shows the roadmap with status, best score and source", () => {
    render(<LearningView store={store} />);
    expect(screen.getByText("Part-time help desk job")).toBeInTheDocument();
    const steps = within(screen.getByRole("list", { name: "Roadmap" })).getAllByRole("listitem");
    expect(steps[0]).toHaveTextContent("Troubleshooting method");
    expect(steps[0]).toHaveTextContent("92%");
    expect(steps[0]).toHaveAttribute("data-status", "passed");
    expect(steps[1]).toHaveAttribute("data-status", "practising");
    expect(steps[1]).toHaveTextContent("58%");
    expect(steps[2]).not.toHaveTextContent("%");
    expect(screen.getAllByRole("button", { name: /source: Microsoft Learn/ })).toHaveLength(2);
    expect(screen.getByRole("combobox", { name: "Topic" })).toHaveValue("t1");
  });

  it("shows the open scenario with its rubric, and the latest grade", () => {
    render(<LearningView store={store} />);
    expect(screen.getByText("Caller: I'm locked out of my account")).toBeInTheDocument();
    expect(screen.getByText(/Scenario · step 3/)).toBeInTheDocument();
    expect(screen.getByText(/Last grade · step 2 · 58%/)).toBeInTheDocument();
    expect(screen.getByText("Check the lease first")).toBeInTheDocument();
    expect(screen.getByText("note 2")).toBeInTheDocument();
  });

  it("says how to start when nothing is saved", () => {
    render(<LearningView store={{ active: "", topics: [], sources: [] }} />);
    expect(screen.getByText(/activate learning mode/)).toBeInTheDocument();
  });
});
