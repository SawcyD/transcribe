import { describe, expect, it } from "vitest";
import { assignSlots, checkPlan, expand, layout, LESSON_PREFIX, MARK_PREFIX, sceneAt, stateAt, type Box, type LessonPlan, type TreeNode } from "./lesson";

const plan = {
  title: "Sliding window",
  blocks: [
    { id: "nums", type: "array", values: [2, 5, 8, 12] },
    { id: "bst", type: "tree", root: { id: "n8", label: "8", left: { id: "n3", label: "3" }, right: { id: "n10", label: "10" } } },
    { id: "t", type: "table", columns: ["key", "count"], rows: [["a", "1"]] },
  ],
  steps: [{ say: "Start" }, { say: "Grow", highlight: ["nums.0-1"], tags: [{ part: "nums.0", text: "left" }] }, { say: "Insert", show: ["n10"], dim: ["t.0.1"] }],
};

export function checkedPlan(): LessonPlan {
  const checked = checkPlan(structuredClone(plan));
  if (!checked.ok) throw new Error(checked.problem);
  return checked.plan;
}

describe("checkPlan", () => {
  it("accepts a good plan and expands parts", () => {
    const good = checkedPlan();
    expect(expand(good, "nums.1-2")).toEqual(["nums.1", "nums.2"]);
    expect(expand(good, "nums")).toEqual(["nums.0", "nums.1", "nums.2", "nums.3"]);
    expect(expand(good, "bst")).toEqual(["n8", "n3", "n10"]);
    expect(expand(good, "n3")).toEqual(["n3"]);
    expect(expand(good, "t.0.1")).toEqual(["t.0.1"]);
    expect(expand(good, "t.0")).toEqual(["t.0.0", "t.0.1"]);
    expect(expand(good, "t.5")).toBeNull();
    expect(expand(good, "nums.9")).toBeNull();
    expect(expand(good, "nums.3-1")).toBeNull();
    expect(expand(good, "nope")).toBeNull();
  });

  it("explains what is wrong instead of throwing", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bad = (change: (p: any) => void) => {
      const copy = structuredClone(plan);
      change(copy);
      const result = checkPlan(copy);
      return result.ok ? "" : result.problem;
    };
    expect(bad((p) => (p.steps[1].highlight = ["nums.7"]))).toContain("nums.7");
    expect(bad((p) => (p.steps = p.steps.slice(0, 2)))).toContain("3 to 12 steps");
    expect(bad((p) => (p.blocks = Array(7).fill(p.blocks[0])))).toContain("1 to 6");
    expect(bad((p) => (p.blocks[1].id = "nums"))).toContain("nums");
    expect(bad((p) => (p.blocks[1].root.left.id = "n8"))).toContain("n8");
    expect(bad((p) => (p.blocks[0].type = "graph"))).toContain("graph");
    expect(bad((p) => (p.steps[0].say = " "))).toContain("say");
    expect(bad((p) => (p.blocks[2].rows = [["only one"]]))).toContain("row");
    expect(bad((p) => (p.blocks[0].id = "a.b"))).toContain("a.b");
    expect(bad((p) => (p.steps[1].tags = [{ part: "nums.0", text: "x".repeat(40) }]))).toContain("24");
    expect(checkPlan(null).ok).toBe(false);
    expect(checkPlan("{").ok).toBe(false);
    expect(checkPlan({ title: "x", blocks: "no", steps: 3 }).ok).toBe(false);
  });

  it("trims and cuts long text", () => {
    const copy = structuredClone(plan);
    copy.steps[0].say = `  ${"w".repeat(400)}  `;
    const checked = checkPlan(copy);
    expect(checked.ok && checked.plan.steps[0].say.length).toBe(300);
  });
});

describe("the board at each step", () => {
  it("keeps what earlier steps showed and dimmed; highlights and tags are for one step", () => {
    const p = checkedPlan();
    expect(stateAt(p, 1).visible.has("n10")).toBe(false);
    expect(stateAt(p, 1).visible.has("n3")).toBe(true);
    expect(stateAt(p, 3).visible.has("n10")).toBe(true);
    expect(stateAt(p, 2).highlighted).toEqual([["nums.0", "nums.1"]]);
    expect(stateAt(p, 3).highlighted).toEqual([]);
    expect(stateAt(p, 2).tags).toEqual([{ part: "nums.0", text: "left" }]);
    expect(stateAt(p, 2).dimmed.has("t.0.1")).toBe(false);
    expect(stateAt(p, 3).dimmed.has("t.0.1")).toBe(true);
    expect(stateAt(p, 99)).toEqual(stateAt(p, 3));
    expect(stateAt(p, 0)).toEqual(stateAt(p, 1));
  });

  it("lays blocks out without overlap, even lopsided trees", () => {
    const lefts = (depth: number): TreeNode => ({ id: `d${depth}`, label: String(depth), ...(depth < 5 ? { left: lefts(depth + 1) } : {}) });
    const p: LessonPlan = {
      title: "t",
      blocks: [
        { id: "a", type: "array", values: [1, 2, 3] },
        { id: "tr", type: "tree", root: lefts(1) },
        { id: "c", type: "chain", items: ["x", "y"] },
        { id: "n", type: "note", text: "hello" },
      ],
      steps: [{ say: "a" }, { say: "b" }, { say: "c" }],
    };
    const boxes = [...layout(p).values()];
    expect(boxes).toHaveLength(3 + 5 + 2 + 1);
    const overlap = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
    boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => expect(overlap(a, b)).toBe(false)));
  });

  it("puts a left child left of its parent and a right child right of it", () => {
    const tree: TreeNode = { id: "n8", label: "8", left: { id: "n3", label: "3", right: { id: "n5", label: "5" } }, right: { id: "n10", label: "10" } };
    const slots = assignSlots(tree);
    expect(slots.get("n3")!).toBeLessThan(slots.get("n5")!);
    expect(slots.get("n5")!).toBeLessThan(slots.get("n8")!);
    expect(slots.get("n8")!).toBeLessThan(slots.get("n10")!);
    const family: TreeNode = { id: "p", label: "p", children: [{ id: "a", label: "a" }, { id: "b", label: "b" }, { id: "c", label: "c" }] };
    const wide = assignSlots(family);
    expect(new Set(["a", "b", "c"].map((id) => wide.get(id))).size).toBe(3);
    expect(wide.get("p")).toBe(wide.get("b"));
  });

  it("draws one outline per highlight group and no hidden parts", () => {
    const p = checkedPlan();
    const two = sceneAt(p, 2);
    const outlines = two.marks.filter((mark) => String(mark.id).startsWith(`${MARK_PREFIX}outline-`));
    expect(outlines).toHaveLength(1);
    const cells = layout(p);
    expect(outlines[0].x).toBe(cells.get("nums.0")!.x - 10);
    expect(outlines[0].width).toBe(cells.get("nums.1")!.x + cells.get("nums.1")!.width - cells.get("nums.0")!.x + 20);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(two.marks.every((mark) => String(mark.id).startsWith(MARK_PREFIX) && (mark as any).customData?.flowMark === true)).toBe(true);
    expect(two.marks.some((mark) => (mark as { label?: { text: string } }).label?.text === "left")).toBe(true);
    expect(two.shapes.some((shape) => shape.id === "lesson-n10")).toBe(false);
    expect(sceneAt(p, 3).shapes.some((shape) => shape.id === "lesson-n10")).toBe(true);
    expect(two.shapes.every((shape) => String(shape.id).startsWith(LESSON_PREFIX))).toBe(true);
    expect(sceneAt(p, 1).marks).toEqual([]);
  });

  it("greys a dimmed part", () => {
    const p = checkedPlan();
    const cell = (n: number) => sceneAt(p, n).shapes.find((shape) => shape.id === "lesson-t.0.1") as { backgroundColor?: string };
    expect(cell(2).backgroundColor).toBe("#ffffff");
    expect(cell(3).backgroundColor).toBe("#e9ecef");
  });
});

describe("graphs and changing values", () => {
  const graphPlan = () => {
    const checked = checkPlan({
      title: "BFS",
      blocks: [
        { id: "g", type: "graph", nodes: [{ id: "a" }, { id: "b", label: "B" }, { id: "c" }, { id: "d" }], edges: [{ from: "a", to: "b" }, { from: "a", to: "c", directed: true }, { from: "b", to: "d" }] },
        { id: "nums", type: "array", values: [3, 1, 2] },
      ],
      steps: [
        { say: "Start at a.", highlight: ["a"] },
        { say: "Visit its neighbours.", highlight: ["a>b", "a>c"], dim: ["a"] },
        { say: "Swap the first two.", set: [{ part: "nums.0", text: "1" }, { part: "nums.1", text: "3" }] },
      ],
    });
    if (!checked.ok) throw new Error(checked.problem);
    return checked.plan;
  };

  it("accepts graphs: nodes and edges are parts, edges show with their ends", () => {
    const p = graphPlan();
    expect(expand(p, "g")).toEqual(["a", "b", "c", "d", "a>b", "a>c", "b>d"]);
    expect(expand(p, "a>b")).toEqual(["a>b"]);
    expect(expand(p, "b>a")).toBeNull();
    expect(stateAt(p, 1).visible.has("a>b")).toBe(true);
  });

  it("explains graph problems", () => {
    const bad = (change: (p: any) => void) => {
      const copy: any = { title: "x", blocks: [{ id: "g", type: "graph", nodes: [{ id: "a" }, { id: "b" }], edges: [{ from: "a", to: "b" }] }], steps: [{ say: "a" }, { say: "b" }, { say: "c" }] };
      change(copy);
      const r = checkPlan(copy);
      return r.ok ? "" : r.problem;
    };
    expect(bad((p) => (p.blocks[0].edges = [{ from: "a", to: "z" }]))).toContain("z");
    expect(bad((p) => (p.blocks[0].nodes[0].id = "a>b"))).toContain("a>b");
    expect(bad((p) => (p.blocks[0].nodes = []))).toContain("1 to 12");
    expect(bad((p) => (p.blocks[0].edges = Array(25).fill({ from: "a", to: "b" })))).toContain("24");
    expect(bad((p) => (p.blocks[0].edges = [{ from: "a", to: "b" }, { from: "a", to: "b" }]))).toContain("twice");
    expect(bad((p) => (p.blocks[0].edges = [{ from: "a", to: "a" }]))).toContain("itself");
  });

  it("changes a value from a step on, and a later step goes back", () => {
    const p = graphPlan();
    expect(stateAt(p, 2).texts.size).toBe(0);
    expect(stateAt(p, 3).texts.get("nums.0")).toBe("1");
    expect(stateAt(p, 3).texts.get("nums.1")).toBe("3");
    const cell = (n: number, leaf: string) => (sceneAt(p, n).shapes.find((shape) => shape.id === `lesson-${leaf}`) as { label?: { text: string } }).label?.text;
    expect(cell(2, "nums.0")).toBe("3");
    expect(cell(3, "nums.0")).toBe("1");
    expect(cell(3, "nums.1")).toBe("3");
  });

  it("rejects set on something that isn't one part or has too much text", () => {
    const bad = (set: unknown) => {
      const r = checkPlan({ title: "x", blocks: [{ id: "nums", type: "array", values: [1, 2] }], steps: [{ say: "a", set }, { say: "b" }, { say: "c" }] });
      return r.ok ? "" : r.problem;
    };
    expect(bad([{ part: "nums", text: "1" }])).toContain("one part");
    expect(bad([{ part: "nums.0", text: "x".repeat(41) }])).toContain("40");
    expect(bad([{ part: "nums.9", text: "1" }])).toContain("nums.9");
    expect(bad("nope")).toContain("set");
  });

  it("draws a laid-out graph, edges as lines, a highlighted edge as a thick accent line", () => {
    const p = graphPlan();
    const nodes = ["a", "b", "c", "d"].map((id) => layout(p).get(id)!);
    nodes.forEach((box, i) => nodes.slice(i + 1).forEach((other) => expect(Math.hypot(box.x - other.x, box.y - other.y)).toBeGreaterThan(70)));
    const one = sceneAt(p, 1);
    expect(one.shapes.filter((s) => String(s.id).startsWith("lesson-") && (s as { type: string }).type === "line" || (s as { type: string }).type === "arrow").length).toBe(3);
    expect(one.shapes.find((s) => s.id === "lesson-a>c")).toMatchObject({ type: "arrow" });
    expect(one.shapes.find((s) => s.id === "lesson-a>b")).toMatchObject({ type: "line" });
    expect(one.marks.filter((m) => String(m.id).startsWith("flowmark-outline-"))).toHaveLength(1); // node a
    const two = sceneAt(p, 2);
    const lines = two.marks.filter((m) => String(m.id).startsWith("flowmark-edge-"));
    expect(lines).toHaveLength(2);
    expect(lines.every((m) => (m as { strokeWidth?: number }).strokeWidth === 6)).toBe(true);
    expect(two.marks.filter((m) => String(m.id).startsWith("flowmark-outline-"))).toHaveLength(0);
  });
});
