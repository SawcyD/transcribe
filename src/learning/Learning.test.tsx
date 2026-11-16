import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LearningStep, LearningStore } from "../lib/native";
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

  it("opens on the step with a scenario, and shows a clicked step's latest grade", () => {
    const spy = actions();
    render(<LearningView store={store} actions={spy} />);
    expect(screen.getByText("Caller: I'm locked out of my account")).toBeInTheDocument();
    expect(screen.getByText(/Scenario · step 3/)).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Next up" })).toHaveTextContent("step 3 of 3");
    expect(screen.queryByText(/Last grade/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /DHCP and DNS/ }));
    expect(spy.focus).toHaveBeenCalledWith("t1", 2);
    expect(screen.getByText(/Last grade · step 2 · 58%/)).toBeInTheDocument();
    expect(screen.getByText("Check the lease first")).toBeInTheDocument();
    expect(screen.getByText("note 2")).toBeInTheDocument();
    expect(screen.queryByText(/Scenario · step 3/)).toBeNull();
  });

  it("keeps the binary search lab off other topics' steps", () => {
    render(<LearningView store={store} actions={actions()} />);
    expect(screen.queryByRole("button", { name: "Start the binary search lab" })).toBeNull();
    expect(screen.getByRole("button", { name: "Try the built-in binary search lab" })).toBeInTheDocument();
  });

  it("says how to start when nothing is saved", () => {
    render(<LearningView store={{ active: "", topics: [], sources: [] }} />);
    expect(screen.getByText(/activate learning mode/)).toBeInTheDocument();
  });
});

const option = (letter: string) => [`${letter} one`, `${letter} two`, `${letter} three`, `${letter} four`];

function quizStore(fromSource = true): LearningStore {
  const step: LearningStep = {
    title: "DHCP and DNS",
    summary: "How a PC gets an address",
    sourceTitle: "Microsoft Learn",
    sourceUrl: "https://learn.microsoft.com/b",
    attempts: [],
    lesson: {
      fromSource,
      basedOn: "https://learn.microsoft.com/b",
      points: ["A DHCP server leases addresses", "DNS turns names into addresses", "No lease means a 169.254 address"],
      images: [],
      candidates: [],
    },
    quiz: {
      fromSource,
      created: "t1",
      questions: [
        { prompt: "What hands out addresses?", options: option("Q1"), answer: 1, chosen: 1 },
        { prompt: "What resolves names?", options: option("Q2"), answer: null, chosen: null },
        { prompt: "What is 169.254?", options: option("Q3"), answer: 2, chosen: 0 },
      ],
      explain: { prompt: "Why can a PC show Wi-Fi but no internet?", answer: "", points: null, note: "" },
    },
  };
  return {
    active: "t1",
    sources: [],
    topics: [{ id: "t1", title: "Help desk", goal: "", updated: "", focus: 2, scenario: null, steps: [{ ...step, title: "Method", lesson: null, quiz: null }, step] }],
  };
}

function actions(heard = false) {
  return {
    answer: vi.fn(() => Promise.resolve()),
    explain: vi.fn(() => Promise.resolve(false)),
    image: vi.fn(() => Promise.resolve("data:image/png;base64,AA==")),
    openLab: vi.fn(() => Promise.resolve()),
    focus: vi.fn(() => Promise.resolve()),
    next: vi.fn(() => Promise.resolve(heard)),
    startBinarySearch: vi.fn(() => Promise.resolve()),
    openBoard: vi.fn(() => Promise.resolve()),
  };
}

describe("the path through a step", () => {
  it("says what's next and asks Flow for it", async () => {
    const spy = actions(true);
    render(<LearningView store={quizStore()} actions={spy} />);
    // Step 1 has nothing yet, so it is next, on its lesson; Flow's focus (step 2) is what's shown.
    const next = screen.getByRole("region", { name: "Next up" });
    expect(next).toHaveTextContent("Next up · step 1 of 2");
    expect(next).toHaveTextContent("Lesson: Flow teaches it from Microsoft Learn.");
    expect(screen.getByRole("region", { name: "Quiz" })).toBeInTheDocument();
    fireEvent.click(within(next).getByRole("button", { name: /Start lesson/ }));
    expect(spy.next).toHaveBeenCalledWith("t1", 1, "lesson");
    await waitFor(() => expect(within(next).getByRole("status")).toHaveTextContent("Asked Flow."));
    expect(screen.getByRole("region", { name: "Lesson" })).toHaveTextContent("No lesson on this step yet");
  });

  it("says how to pick up when Flow isn't in a call", async () => {
    const spy = actions(false);
    render(<LearningView store={quizStore()} actions={spy} />);
    fireEvent.click(screen.getByRole("tab", { name: /Practice/ }));
    fireEvent.click(screen.getByRole("button", { name: "Practise with Flow" }));
    expect(spy.next).toHaveBeenCalledWith("t1", 2, "practice");
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/Flow isn't in a call/));
  });

  it("shows one stage at a time, starting on the one the step is at", () => {
    render(<LearningView store={quizStore()} actions={actions()} />);
    expect(screen.getByRole("tab", { name: /Quiz 1\/3/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("region", { name: "Lesson" })).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: /Lesson/ }));
    expect(screen.getByRole("region", { name: "Lesson" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Quiz" })).toBeNull();
  });

  it("says when every step is passed", () => {
    const done = structuredClone(store);
    done.topics[0].scenario = null;
    done.topics[0].steps = [done.topics[0].steps[0]];
    render(<LearningView store={done} actions={actions()} />);
    expect(screen.getByRole("region", { name: "Next up" })).toHaveTextContent("Every step is passed");
  });
});

describe("lessons and quizzes", () => {
  it("opens a lesson's whiteboard from the Lesson tab, only when it has one", () => {
    const spy = actions();
    const taught = quizStore();
    taught.topics[0].steps[1].lesson!.board = "Lesson - DHCP";
    render(<LearningView store={taught} actions={spy} />);
    fireEvent.click(screen.getByRole("tab", { name: /Lesson/ }));
    fireEvent.click(screen.getByRole("button", { name: "Open on whiteboard" }));
    expect(spy.openBoard).toHaveBeenCalledWith("Lesson - DHCP");
    cleanup();
    render(<LearningView store={quizStore()} actions={actions()} />);
    fireEvent.click(screen.getByRole("tab", { name: /Lesson/ }));
    expect(screen.queryByRole("button", { name: "Open on whiteboard" })).toBeNull();
  });

  it("shows the focused step's lesson with its source, or says it's from Flow's own knowledge", () => {
    render(<LearningView store={quizStore()} actions={actions()} />);
    fireEvent.click(screen.getByRole("tab", { name: /Lesson/ }));
    const lesson = screen.getByRole("region", { name: "Lesson" });
    expect(lesson).toHaveTextContent("Lesson · step 2: DHCP and DNS");
    expect(lesson).toHaveTextContent("Based on: Microsoft Learn");
    expect(within(lesson).getAllByRole("listitem")).toHaveLength(3);
    cleanup();
    render(<LearningView store={quizStore(false)} actions={actions()} />);
    expect(screen.getByRole("region", { name: "Quiz" })).toHaveTextContent("From Flow's own knowledge");
    fireEvent.click(screen.getByRole("tab", { name: /Lesson/ }));
    expect(screen.getByRole("region", { name: "Lesson" })).toHaveTextContent("From Flow's own knowledge");
  });

  it("marks answered questions and lets unanswered ones be clicked", () => {
    const spy = actions();
    render(<LearningView store={quizStore()} actions={spy} />);
    const quiz = screen.getByRole("region", { name: "Quiz" });
    expect(quiz).toHaveTextContent("Quiz · 2/3 answered · 1 right");
    const [first, second, third] = within(quiz).getAllByRole("group");
    within(first).getAllByRole("button").forEach((button) => expect(button).toBeDisabled());
    expect(within(first).getByRole("button", { name: /B\. Q1 two/ })).toHaveAttribute("data-result", "right");
    expect(within(third).getByRole("button", { name: /A\. Q3 one/ })).toHaveAttribute("data-result", "wrong");
    expect(within(third).getByRole("button", { name: /C\. Q3 three/ })).toHaveAttribute("data-result", "key");
    expect(within(second).queryByText((_, element) => element?.getAttribute("data-result") === "key")).toBeNull();
    fireEvent.click(within(second).getByRole("button", { name: /B\. Q2 two/ }));
    expect(spy.answer).toHaveBeenCalledWith("t1", 2, 2, 1);
    const badges = within(screen.getByRole("list", { name: "Roadmap" })).getAllByRole("listitem")[1];
    expect(badges).toHaveTextContent("Lesson ✓");
    expect(badges).toHaveTextContent("Quiz 1/3");
  });

  it("sends a typed explanation and says when Flow will grade it", async () => {
    const spy = actions();
    render(<LearningView store={quizStore()} actions={spy} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Why can a PC show Wi-Fi but no internet?" }), { target: { value: "No DHCP lease" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(spy.explain).toHaveBeenCalledWith("t1", 2, "No DHCP lease");
    await waitFor(() => expect(screen.getByText(/Flow grades this when you're in a call/)).toBeInTheDocument());
  });
});

describe("code labs", () => {
  function labStore(): LearningStore {
    const store = quizStore();
    const step = store.topics[0].steps[1];
    step.labs = [
      {
        id: "lab1",
        title: "Fix the customer search",
        story: "Acme's support tool can't find customers by name.",
        task: "Make find_customer ignore case.",
        folder: String.raw`C:\Users\me\Documents\VoiceFlow Labs\help-desk\02-fix-the-customer-search`,
        files: ["customers.py"],
        created: "t2",
        runs: [
          { at: "t3", graded: false, passed: 1, total: 2, timedOut: false, output: "test_case ... FAIL" },
          { at: "t4", graded: true, passed: 9, total: 11, timedOut: false, output: "", failing: ["test_empty (hidden)"] },
        ],
      },
    ];
    return store;
  }

  it("gives a lab Flow wrote the full lab view: story, checklist, hint, check and submit", async () => {
    const view = {
      id: "lab1",
      title: "Fix the customer search",
      task: "Make find_customer ignore case.",
      folder: "",
      files: ["README.md", "customers.py", "test_visible.py"],
      steps: [
        { title: "Exact match", done: true },
        { title: "Ignore case", done: false },
      ],
      current: 2,
      feedback: "test_case is failing.",
      lastCheck: null,
      submission: null,
    };
    const labActions = { view: vi.fn(() => Promise.resolve(view)), act: vi.fn(() => Promise.resolve(view)), openLab: vi.fn(() => Promise.resolve()), openWhiteboard: vi.fn(() => Promise.resolve()) };
    render(<LearningView store={labStore()} actions={actions()} labActions={labActions} />);
    const lab = await screen.findByRole("region", { name: "Lab" });
    expect(labActions.view).toHaveBeenCalledWith("lab1");
    expect(lab).toHaveTextContent("Fix the customer search");
    expect(lab).toHaveTextContent("Acme's support tool can't find customers by name.");
    expect(lab).toHaveTextContent("1 of 2 steps");
    expect(lab).toHaveTextContent("test_case is failing.");
    expect(within(lab).queryByRole("button", { name: /Open whiteboard/ })).toBeNull();
    fireEvent.click(within(lab).getByRole("button", { name: /Hint/ }));
    expect(labActions.act).toHaveBeenCalledWith("lab1", "hint");
    fireEvent.click(within(lab).getByRole("button", { name: "Open in VS Code" }));
    expect(labActions.openLab).toHaveBeenCalledWith("t1", 2);
    const row = within(screen.getByRole("list", { name: "Roadmap" })).getAllByRole("listitem")[1];
    expect(row).toHaveTextContent("Lab 82%");
    expect(row).toHaveAttribute("data-status", "passed");
  });
});
