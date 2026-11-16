/**
 * Whiteboard lessons: the plan Flow sends, checked and turned into what the
 * board shows at each step. Pure functions; Whiteboard.tsx applies them.
 * See docs/superpowers/specs/2026-11-15-whiteboard-teaching-design.md.
 */

import type { convertToExcalidrawElements } from "@excalidraw/excalidraw";

export const MAX_BLOCKS = 6;
export const MIN_STEPS = 3;
export const MAX_STEPS = 12;
const MAX_ARRAY = 16;
const MAX_CHAIN = 10;
const MAX_COLUMNS = 6;
const MAX_ROWS = 8;
const MAX_NODES = 31;
const MAX_GRAPH_NODES = 12;
const MAX_GRAPH_EDGES = 24;
const MAX_SET = 40;
const MAX_TAG = 24;
const MAX_SAY = 300;
const MAX_CHECK = 200;

export interface TreeNode {
  id: string;
  label: string;
  left?: TreeNode;
  right?: TreeNode;
  children?: TreeNode[];
}

export type Block =
  | { id: string; type: "array"; values: (string | number)[]; title?: string }
  | { id: string; type: "tree"; root: TreeNode; title?: string }
  | { id: string; type: "chain"; items: string[]; arrows?: boolean; title?: string }
  | { id: string; type: "table"; columns: string[]; rows: string[][]; title?: string }
  | { id: string; type: "graph"; nodes: GraphNode[]; edges: GraphEdge[]; title?: string }
  | { id: string; type: "note"; text: string };

export interface GraphNode {
  id: string;
  label?: string;
}

/** An edge is the part `from>to`. */
export interface GraphEdge {
  from: string;
  to: string;
  directed?: boolean;
}

export interface LessonStep {
  /** One sentence: the point of this step. */
  say: string;
  /** Parts that appear at this step and stay. */
  show?: string[];
  /** Parts outlined during this step only; each entry gets one outline. */
  highlight?: string[];
  /** Parts greyed from this step on. */
  dim?: string[];
  /** Changes one part's text from this step on (a swap, a distance updating). */
  set?: { part: string; text: string }[];
  /** Pointer labels during this step, like "left". */
  tags?: { part: string; text: string }[];
  /** A question to ask and wait on before going on. */
  check?: string;
}

export interface LessonPlan {
  title: string;
  blocks: Block[];
  steps: LessonStep[];
}

/** A tree's nodes, parents before children, left before right. */
export function nodesOf(root: TreeNode): TreeNode[] {
  return [root, ...kids(root).flatMap(nodesOf)];
}

export function kids(node: TreeNode): TreeNode[] {
  return node.children ?? [node.left, node.right].filter((child): child is TreeNode => child !== undefined);
}

/** Every single part of a block, in reading order. */
function leaves(block: Block): string[] {
  switch (block.type) {
    case "array":
      return block.values.map((_, index) => `${block.id}.${index}`);
    case "chain":
      return block.items.map((_, index) => `${block.id}.${index}`);
    case "table":
      return block.rows.flatMap((row, r) => row.map((_, c) => `${block.id}.${r}.${c}`));
    case "tree":
      return nodesOf(block.root).map((node) => node.id);
    case "graph":
      return [...block.nodes.map((node) => node.id), ...block.edges.map(edgeId)];
    case "note":
      return [block.id];
  }
}

export const edgeId = (edge: GraphEdge) => `${edge.from}>${edge.to}`;

/** Leaf part ids a part stands for, or null if it names nothing. */
export function expand(plan: LessonPlan, part: string): string[] | null {
  const block = plan.blocks.find((candidate) => candidate.id === part);
  if (block) return leaves(block);
  const all = plan.blocks.flatMap(leaves);
  if (all.includes(part)) return [part];
  // A table row: "t.1".
  const row = /^([^.\s]+)\.(\d+)$/.exec(part);
  const table = row && plan.blocks.find((candidate) => candidate.id === row[1] && candidate.type === "table");
  if (row && table && table.type === "table") {
    const cells = table.rows[Number(row[2])];
    return cells ? cells.map((_, c) => `${table.id}.${row[2]}.${c}`) : null;
  }
  // A run of array cells: "nums.2-4".
  const run = /^([^.\s]+)\.(\d+)-(\d+)$/.exec(part);
  const owner = run && plan.blocks.find((candidate) => candidate.id === run[1] && candidate.type === "array");
  if (!run || !owner || owner.type !== "array") return null;
  const [from, to] = [Number(run[2]), Number(run[3])];
  if (from > to || to >= owner.values.length) return null;
  return Array.from({ length: to - from + 1 }, (_, offset) => `${owner.id}.${from + offset}`);
}

type Checked = { ok: true; plan: LessonPlan } | { ok: false; problem: string };
type Raw = Record<string, unknown>;

const isObject = (value: unknown): value is Raw => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown, most = 200): string => (typeof value === "string" || typeof value === "number" ? String(value).trim().slice(0, most) : "");
const idOk = (id: string) => id.length > 0 && id.length <= 40 && !/[.\s>]/.test(id);

/** A problem with the plan, as a sentence. */
class Problem extends Error {}

function readNode(raw: unknown, seen: Set<string>): TreeNode {
  if (!isObject(raw)) throw new Problem("Every tree node needs an id and a label.");
  const id = text(raw.id);
  if (!idOk(id)) throw new Problem(`"${id}" can't be an id: ids are short, with no dots or spaces.`);
  if (seen.has(id)) throw new Problem(`The id ${id} is used twice; every block and tree node needs its own.`);
  seen.add(id);
  if (seen.size > 200) throw new Problem("That lesson has too many parts.");
  const node: TreeNode = { id, label: text(raw.label, 24) || id };
  if (raw.children !== undefined) {
    if (raw.left !== undefined || raw.right !== undefined) throw new Problem(`Node ${id} has both children and left/right; use one or the other.`);
    if (!Array.isArray(raw.children)) throw new Problem(`Node ${id}'s children must be a list.`);
    node.children = raw.children.map((child) => readNode(child, seen));
  } else {
    if (raw.left !== undefined && raw.left !== null) node.left = readNode(raw.left, seen);
    if (raw.right !== undefined && raw.right !== null) node.right = readNode(raw.right, seen);
  }
  return node;
}

function readBlock(raw: unknown, seen: Set<string>): Block {
  if (!isObject(raw)) throw new Problem("Every block needs an id and a type.");
  const id = text(raw.id);
  if (!idOk(id)) throw new Problem(`"${id}" can't be an id: ids are short, with no dots or spaces.`);
  if (seen.has(id)) throw new Problem(`The id ${id} is used twice; every block and tree node needs its own.`);
  seen.add(id);
  const title = text(raw.title, 60) || undefined;
  const strings = (value: unknown, most: number, what: string): string[] => {
    if (!Array.isArray(value) || value.length === 0 || value.length > most) throw new Problem(`Block ${id} needs 1 to ${most} ${what}.`);
    return value.map((item) => text(item, 40));
  };
  switch (raw.type) {
    case "array":
      return { id, type: "array", values: strings(raw.values, MAX_ARRAY, "values"), title };
    case "chain":
      return { id, type: "chain", items: strings(raw.items, MAX_CHAIN, "items"), arrows: raw.arrows !== false, title };
    case "table": {
      const columns = strings(raw.columns, MAX_COLUMNS, "columns");
      if (!Array.isArray(raw.rows) || raw.rows.length === 0 || raw.rows.length > MAX_ROWS) throw new Problem(`Block ${id} needs 1 to ${MAX_ROWS} rows.`);
      const rows = raw.rows.map((row) => {
        if (!Array.isArray(row) || row.length !== columns.length) throw new Problem(`Every row of ${id} needs ${columns.length} cells, one per column.`);
        return row.map((cell) => text(cell, 40));
      });
      return { id, type: "table", columns, rows, title };
    }
    case "tree": {
      const before = seen.size;
      const root = readNode(raw.root, seen);
      if (seen.size - before > MAX_NODES) throw new Problem(`The tree ${id} has more than ${MAX_NODES} nodes; keep it small.`);
      return { id, type: "tree", root, title };
    }
    case "graph": {
      if (!Array.isArray(raw.nodes) || raw.nodes.length === 0 || raw.nodes.length > MAX_GRAPH_NODES) throw new Problem(`The graph ${id} needs 1 to ${MAX_GRAPH_NODES} nodes.`);
      const nodes = raw.nodes.map((node): GraphNode => {
        if (!isObject(node)) throw new Problem(`Every node of ${id} needs an id.`);
        const nodeId = text(node.id);
        if (!idOk(nodeId)) throw new Problem(`"${nodeId}" can't be a node id: ids are short, with no dots, spaces or >.`);
        if (seen.has(nodeId)) throw new Problem(`The id ${nodeId} is used twice; every block and node needs its own.`);
        seen.add(nodeId);
        return { id: nodeId, label: text(node.label, 24) || undefined };
      });
      const rawEdges = raw.edges === undefined ? [] : raw.edges;
      if (!Array.isArray(rawEdges) || rawEdges.length > MAX_GRAPH_EDGES) throw new Problem(`The graph ${id} has at most ${MAX_GRAPH_EDGES} edges.`);
      const edges: GraphEdge[] = [];
      for (const edge of rawEdges) {
        const from = isObject(edge) ? text(edge.from) : "";
        const to = isObject(edge) ? text(edge.to) : "";
        for (const end of [from, to]) if (!nodes.some((node) => node.id === end)) throw new Problem(`An edge of ${id} names ${end || "nothing"}, which isn't one of its nodes.`);
        if (from === to) throw new Problem(`The edge ${from}>${to} joins a node to itself, which can't be drawn.`);
        const next: GraphEdge = { from, to, directed: isObject(edge) && edge.directed === true };
        if (edges.some((earlier) => edgeId(earlier) === edgeId(next))) throw new Problem(`The edge ${edgeId(next)} is listed twice.`);
        edges.push(next);
      }
      return { id, type: "graph", nodes, edges, title };
    }
    case "note": {
      const body = text(raw.text, 400);
      if (!body) throw new Problem(`The note ${id} needs its text.`);
      return { id, type: "note", text: body };
    }
    default:
      throw new Problem(`"${text(raw.type) || "nothing"}" isn't a block type. Use array, tree, chain, table, graph or note.`);
  }
}

function readStep(raw: unknown, index: number, known: (part: string) => boolean, single: (part: string) => boolean): LessonStep {
  if (!isObject(raw)) throw new Problem(`Step ${index + 1} needs its say.`);
  const say = text(raw.say, MAX_SAY);
  if (!say) throw new Problem(`Step ${index + 1} needs its say: one sentence with the point of the step.`);
  const parts = (key: string): string[] | undefined => {
    const value = raw[key];
    if (value === undefined || value === null) return undefined;
    if (!Array.isArray(value)) throw new Problem(`Step ${index + 1}'s ${key} must be a list of parts.`);
    return value.map((item) => {
      const part = text(item, 60);
      if (!known(part)) throw new Problem(`Step ${index + 1} names ${part || "an empty part"}, which isn't a part of any block.`);
      return part;
    });
  };
  const step: LessonStep = { say };
  for (const key of ["show", "highlight", "dim"] as const) {
    const listed = parts(key);
    if (listed?.length) step[key] = listed;
  }
  if (raw.tags !== undefined && raw.tags !== null) {
    if (!Array.isArray(raw.tags)) throw new Problem(`Step ${index + 1}'s tags must be a list.`);
    const tags = raw.tags.map((tag) => {
      const part = isObject(tag) ? text(tag.part, 60) : "";
      const label = isObject(tag) ? text(tag.text, 100) : "";
      if (!known(part)) throw new Problem(`Step ${index + 1} tags ${part || "an empty part"}, which isn't a part of any block.`);
      if (!label || label.length > MAX_TAG) throw new Problem(`A tag's text is 1 to ${MAX_TAG} characters, like "left".`);
      return { part, text: label };
    });
    if (tags.length) step.tags = tags;
  }
  if (raw.set !== undefined && raw.set !== null) {
    if (!Array.isArray(raw.set)) throw new Problem(`Step ${index + 1}'s set must be a list of { part, text }.`);
    const changes = raw.set.map((change) => {
      const part = isObject(change) ? text(change.part, 60) : "";
      const value = isObject(change) ? text(change.text, 100) : "";
      if (!known(part)) throw new Problem(`Step ${index + 1} sets ${part || "an empty part"}, which isn't a part of any block.`);
      if (!single(part)) throw new Problem(`Step ${index + 1} sets ${part}, which is more than one part; set one cell, node or item at a time.`);
      if (value.length > MAX_SET) throw new Problem(`A set's text is at most ${MAX_SET} characters.`);
      return { part, text: value };
    });
    if (changes.length) step.set = changes;
  }
  const check = text(raw.check, MAX_CHECK);
  if (check) step.check = check;
  return step;
}

/** Reads a plan a model wrote. Problems come back as a sentence it can act on. */
export function checkPlan(raw: unknown): Checked {
  try {
    if (!isObject(raw)) throw new Problem("Send the lesson as a title, blocks and steps.");
    const title = text(raw.title, 80);
    if (!title) throw new Problem("The lesson needs a title.");
    if (!Array.isArray(raw.blocks) || raw.blocks.length === 0 || raw.blocks.length > MAX_BLOCKS) throw new Problem(`A lesson has 1 to ${MAX_BLOCKS} blocks.`);
    if (!Array.isArray(raw.steps) || raw.steps.length < MIN_STEPS || raw.steps.length > MAX_STEPS) throw new Problem(`A lesson has ${MIN_STEPS} to ${MAX_STEPS} steps.`);
    const seen = new Set<string>();
    const blocks = raw.blocks.map((block) => readBlock(block, seen));
    const draft: LessonPlan = { title, blocks, steps: [] };
    const steps = raw.steps.map((step, index) => readStep(step, index, (part) => expand(draft, part) !== null, (part) => expand(draft, part)?.length === 1));
    return { ok: true, plan: { title, blocks, steps } };
  } catch (cause) {
    if (cause instanceof Problem) return { ok: false, problem: cause.message };
    return { ok: false, problem: "The lesson plan couldn't be read." };
  }
}

// ---------------------------------------------------------------- layout

type Skeleton = NonNullable<Parameters<typeof convertToExcalidrawElements>[0]>[number];

/** Saved lesson shapes have ids starting with this; stepping only ever touches them. */
export const LESSON_PREFIX = "lesson-";
/** Outlines and tags: drawn over the board, never saved. */
export const MARK_PREFIX = "flowmark-";

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const CELL = 120;
const CELL_HEIGHT = 72;
const CHAIN_WIDTH = 160;
const CHAIN_HEIGHT = 64;
const CHAIN_GAP = 60;
const NODE = 64;
const SLOT = 90;
const LEVEL = 110;
/** Room under a block for tags before the next block starts. */
const BLOCK_GAP = 150;
const TITLE_HEIGHT = 44;
const INK = "#1e1e1e";
const ACCENT = "#6741d9";
const TAG_FILL = "#e5dbff";
const GREY = "#e9ecef";
const FAINT = "#868e96";
const PAD = 10;

/**
 * Gives every node of a tree a column ("slot"), so that drawn at
 * x = slot * SLOT and y = depth * LEVEL no two nodes collide and the tree
 * reads the way a person would draw it. Slots may be fractions.
 */
export function assignSlots(root: TreeNode): Map<string, number> {
  const slots = new Map<string, number>();
  let next = 0;

  const walk = (node: TreeNode) => {
    if (node.children !== undefined) {
      if (node.children.length === 0) {
        slots.set(node.id, next++);
      } else {
        node.children.forEach(walk);
        const first = slots.get(node.children[0].id)!;
        const last = slots.get(node.children[node.children.length - 1].id)!;
        slots.set(node.id, (first + last) / 2);
      }
      return;
    }

    if (node.left) walk(node.left);
    slots.set(node.id, next++);
    if (node.right) walk(node.right);
  };

  walk(root);
  return slots;
}

function depths(root: TreeNode): Map<string, number> {
  const found = new Map<string, number>();
  const walk = (node: TreeNode, depth: number) => {
    found.set(node.id, depth);
    kids(node).forEach((child) => walk(child, depth + 1));
  };
  walk(root, 0);
  return found;
}

interface Placed {
  boxes: Map<string, Box>;
  /** Where each block starts, and where its body starts under any title. */
  blocks: { block: Block; x: number; y: number; bodyY: number }[];
}

function place(plan: LessonPlan): Placed {
  const boxes = new Map<string, Box>();
  const blocks: Placed["blocks"] = [];
  let y = 0;
  for (const block of plan.blocks) {
    const hasTitle = block.type !== "note" && Boolean(block.title);
    const bodyY = y + (hasTitle ? TITLE_HEIGHT : 0);
    let height = 0;
    switch (block.type) {
      case "array":
        // Index numbers sit above the cells.
        block.values.forEach((_, index) => boxes.set(`${block.id}.${index}`, { x: index * CELL, y: bodyY + 34, width: CELL, height: CELL_HEIGHT }));
        height = 34 + CELL_HEIGHT;
        break;
      case "chain":
        block.items.forEach((_, index) => boxes.set(`${block.id}.${index}`, { x: index * (CHAIN_WIDTH + CHAIN_GAP), y: bodyY, width: CHAIN_WIDTH, height: CHAIN_HEIGHT }));
        height = CHAIN_HEIGHT;
        break;
      case "table":
        // The header row is drawn above the first row of cells.
        block.rows.forEach((row, r) => row.forEach((_, c) => boxes.set(`${block.id}.${r}.${c}`, { x: c * CELL, y: bodyY + 40 + r * CELL_HEIGHT, width: CELL, height: CELL_HEIGHT })));
        height = 40 + block.rows.length * CELL_HEIGHT;
        break;
      case "tree": {
        const slots = assignSlots(block.root);
        const levels = depths(block.root);
        const least = Math.min(0, ...slots.values());
        for (const node of nodesOf(block.root)) {
          boxes.set(node.id, { x: ((slots.get(node.id) ?? 0) - least) * SLOT, y: bodyY + (levels.get(node.id) ?? 0) * LEVEL, width: NODE, height: NODE });
        }
        height = Math.max(...levels.values()) * LEVEL + NODE;
        break;
      }
      case "graph": {
        // Nodes round a circle, the first at the top, going clockwise.
        const count = block.nodes.length;
        const radius = Math.max(120, count * 17);
        block.nodes.forEach((node, index) => {
          const angle = -Math.PI / 2 + (2 * Math.PI * index) / count;
          boxes.set(node.id, { x: radius + NODE / 2 + radius * Math.cos(angle) - NODE / 2, y: bodyY + radius + NODE / 2 + radius * Math.sin(angle) - NODE / 2, width: NODE, height: NODE });
        });
        height = 2 * radius + NODE;
        break;
      }
      case "note": {
        const lines = Math.max(1, Math.ceil(block.text.length / 60));
        boxes.set(block.id, { x: 0, y: bodyY, width: 640, height: lines * 30 });
        height = lines * 30;
        break;
      }
    }
    blocks.push({ block, x: 0, y, bodyY });
    y = bodyY + height + BLOCK_GAP;
  }
  return { boxes, blocks };
}

/** Where every leaf part sits. Blocks stack top to bottom. */
export function layout(plan: LessonPlan): Map<string, Box> {
  return place(plan).boxes;
}

// ---------------------------------------------------------------- state

export interface StepState {
  visible: Set<string>;
  /** One group of leaf parts per outline. */
  highlighted: string[][];
  dimmed: Set<string>;
  /** Parts whose text a step changed, with the text now. */
  texts: Map<string, string>;
  tags: { part: string; text: string }[];
}

/** What the board shows at step n (from 1; out-of-range steps are clamped). */
export function stateAt(plan: LessonPlan, n: number): StepState {
  const at = Math.min(Math.max(Math.trunc(n) || 1, 1), plan.steps.length);
  const all = (parts: string[] | undefined) => (parts ?? []).flatMap((part) => expand(plan, part) ?? []);
  const appearsLater = new Set(plan.steps.flatMap((step) => all(step.show)));
  const visible = new Set(plan.blocks.flatMap(leaves).filter((leaf) => !appearsLater.has(leaf)));
  const dimmed = new Set<string>();
  const texts = new Map<string, string>();
  for (const step of plan.steps.slice(0, at)) {
    all(step.show).forEach((leaf) => visible.add(leaf));
    all(step.dim).forEach((leaf) => dimmed.add(leaf));
    for (const change of step.set ?? []) all([change.part]).forEach((leaf) => texts.set(leaf, change.text));
  }
  const now = plan.steps[at - 1];
  const highlighted = (now.highlight ?? []).map((part) => (expand(plan, part) ?? []).filter((leaf) => visible.has(leaf))).filter((group) => group.length > 0);
  const tags = (now.tags ?? []).flatMap((tag) => {
    const leaf = expand(plan, tag.part)?.[0];
    return leaf && visible.has(leaf) ? [{ part: leaf, text: tag.text }] : [];
  });
  return { visible, highlighted, dimmed, texts, tags };
}

// ---------------------------------------------------------------- scene

const mark = (shape: Record<string, unknown>): Skeleton => ({ ...shape, customData: { flowMark: true } }) as unknown as Skeleton;

/** An outline (and optional label) around the given boxes, as overlay marks. */
export function outline(boxes: Box[], label?: string, key = "0"): Skeleton[] {
  if (boxes.length === 0) return [];
  const left = Math.min(...boxes.map((box) => box.x)) - PAD;
  const top = Math.min(...boxes.map((box) => box.y)) - PAD;
  const right = Math.max(...boxes.map((box) => box.x + box.width)) + PAD;
  const bottom = Math.max(...boxes.map((box) => box.y + box.height)) + PAD;
  const marks = [mark({ type: "rectangle", id: `${MARK_PREFIX}outline-${key}`, x: left, y: top, width: right - left, height: bottom - top, strokeColor: ACCENT, strokeWidth: 4, backgroundColor: "transparent", roundness: { type: 3 } })];
  if (label) marks.push(mark({ type: "text", id: `${MARK_PREFIX}outline-${key}-label`, x: left, y: top - 30, text: label, fontSize: 20, strokeColor: ACCENT }));
  return marks;
}

/** A pointer tag for a part: under it with an arrow, or beside a tree node. */
function tagMarks(box: Box, label: string, row: number, beside: boolean, key: string): Skeleton[] {
  const tag = { type: "rectangle", width: 76, height: 30, backgroundColor: TAG_FILL, fillStyle: "solid", strokeColor: ACCENT, roundness: { type: 3 }, label: { text: label, fontSize: 16 } };
  if (beside) return [mark({ ...tag, id: `${MARK_PREFIX}tag-${key}`, x: box.x - 84, y: box.y + box.height / 2 - 15 - row * 34 })];
  const x = box.x + box.width / 2;
  const top = box.y + box.height + 8 + row * 40;
  return [
    ...(row === 0 ? [mark({ type: "arrow", id: `${MARK_PREFIX}tag-${key}-arrow`, x, y: top + 34, points: [[0, 0], [0, -30]], strokeColor: ACCENT, strokeWidth: 2 })] : []),
    mark({ ...tag, id: `${MARK_PREFIX}tag-${key}`, x: x - 38, y: top + 38 }),
  ];
}

/** A line between two node circles, trimmed to their edges so an arrowhead shows. */
function segment(a: Box, b: Box): { x: number; y: number; dx: number; dy: number } {
  const r = NODE / 2;
  const [ax, ay, bx, by] = [a.x + r, a.y + r, b.x + r, b.y + r];
  const length = Math.hypot(bx - ax, by - ay) || 1;
  const [ux, uy] = [(bx - ax) / length, (by - ay) / length];
  return { x: ax + ux * r, y: ay + uy * r, dx: bx - ax - 2 * ux * r, dy: by - ay - 2 * uy * r };
}

/** The saved lesson shapes and the overlay marks for step n. */
export function sceneAt(plan: LessonPlan, n: number): { shapes: Skeleton[]; marks: Skeleton[] } {
  const { boxes, blocks } = place(plan);
  const state = stateAt(plan, n);
  const shapes: Record<string, unknown>[] = [];
  const cell = (leaf: string, label: string, extra: Record<string, unknown> = {}) => {
    const box = boxes.get(leaf);
    if (!box || !state.visible.has(leaf)) return;
    const dim = state.dimmed.has(leaf);
    shapes.push({ type: "rectangle", id: `${LESSON_PREFIX}${leaf}`, ...box, backgroundColor: dim ? GREY : "#ffffff", fillStyle: "solid", strokeColor: dim ? FAINT : INK, strokeWidth: 2, label: { text: state.texts.get(leaf) ?? label, fontSize: 22, strokeColor: dim ? FAINT : INK }, ...extra });
  };
  for (const { block, x, y, bodyY } of blocks) {
    const anyVisible = leaves(block).some((leaf) => state.visible.has(leaf));
    if (block.type !== "note" && block.title && anyVisible) shapes.push({ type: "text", id: `${LESSON_PREFIX}${block.id}-title`, x, y, text: block.title, fontSize: 24, strokeColor: INK });
    switch (block.type) {
      case "array":
        block.values.forEach((value, index) => {
          const leaf = `${block.id}.${index}`;
          if (state.visible.has(leaf)) shapes.push({ type: "text", id: `${LESSON_PREFIX}${leaf}-index`, x: index * CELL + CELL / 2 - 6, y: bodyY, text: String(index), fontSize: 18, strokeColor: FAINT });
          cell(leaf, String(value));
        });
        break;
      case "chain":
        block.items.forEach((item, index) => {
          const leaf = `${block.id}.${index}`;
          cell(leaf, item, { roundness: { type: 3 } });
          const box = boxes.get(leaf);
          if (index > 0 && block.arrows !== false && box && state.visible.has(leaf) && state.visible.has(`${block.id}.${index - 1}`)) {
            shapes.push({ type: "arrow", id: `${LESSON_PREFIX}${leaf}-arrow`, x: box.x - CHAIN_GAP + 6, y: box.y + box.height / 2, points: [[0, 0], [CHAIN_GAP - 12, 0]], strokeColor: INK, strokeWidth: 2 });
          }
        });
        break;
      case "table":
        if (anyVisible) block.columns.forEach((column, c) => shapes.push({ type: "text", id: `${LESSON_PREFIX}${block.id}-head-${c}`, x: c * CELL + 8, y: bodyY + 8, text: column, fontSize: 18, strokeColor: ACCENT }));
        block.rows.forEach((row, r) => row.forEach((value, c) => cell(`${block.id}.${r}.${c}`, value)));
        break;
      case "tree":
        for (const node of nodesOf(block.root)) {
          const box = boxes.get(node.id);
          if (!box || !state.visible.has(node.id)) continue;
          const dim = state.dimmed.has(node.id);
          for (const child of kids(node)) {
            const to = boxes.get(child.id);
            if (!to || !state.visible.has(child.id)) continue;
            const from = { x: box.x + NODE / 2, y: box.y + NODE };
            shapes.push({ type: "line", id: `${LESSON_PREFIX}${child.id}-arrow`, x: from.x, y: from.y, points: [[0, 0], [to.x + NODE / 2 - from.x, to.y - from.y]], strokeColor: FAINT, strokeWidth: 2 });
          }
          shapes.push({ type: "ellipse", id: `${LESSON_PREFIX}${node.id}`, ...box, backgroundColor: dim ? GREY : "#ffffff", fillStyle: "solid", strokeColor: dim ? FAINT : INK, strokeWidth: 2, label: { text: state.texts.get(node.id) ?? node.label, fontSize: 20, strokeColor: dim ? FAINT : INK } });
        }
        break;
      case "graph":
        // Edges first, so the nodes sit on top of their ends.
        for (const edge of block.edges) {
          const leaf = edgeId(edge);
          const [from, to] = [boxes.get(edge.from), boxes.get(edge.to)];
          if (!from || !to || ![leaf, edge.from, edge.to].every((part) => state.visible.has(part))) continue;
          const { x, y, dx, dy } = segment(from, to);
          shapes.push({ type: edge.directed ? "arrow" : "line", id: `${LESSON_PREFIX}${leaf}`, x, y, points: [[0, 0], [dx, dy]], strokeColor: state.dimmed.has(leaf) ? FAINT : INK, strokeWidth: 2 });
        }
        for (const node of block.nodes) {
          const box = boxes.get(node.id);
          if (!box || !state.visible.has(node.id)) continue;
          const dim = state.dimmed.has(node.id);
          shapes.push({ type: "ellipse", id: `${LESSON_PREFIX}${node.id}`, ...box, backgroundColor: dim ? GREY : "#ffffff", fillStyle: "solid", strokeColor: dim ? FAINT : INK, strokeWidth: 2, label: { text: state.texts.get(node.id) ?? node.label ?? node.id, fontSize: 20, strokeColor: dim ? FAINT : INK } });
        }
        break;
      case "note": {
        const box = boxes.get(block.id);
        if (box && state.visible.has(block.id)) shapes.push({ type: "text", id: `${LESSON_PREFIX}${block.id}`, x: box.x, y: box.y, text: state.texts.get(block.id) ?? block.text, fontSize: 20, strokeColor: state.dimmed.has(block.id) ? FAINT : INK });
        break;
      }
    }
  }
  const treeNodes = new Set(plan.blocks.flatMap((block) => (block.type === "tree" ? leaves(block) : [])));
  const edges = new Map(plan.blocks.flatMap((block) => (block.type === "graph" ? block.edges.map((edge): [string, GraphEdge] => [edgeId(edge), edge]) : [])));
  const marks = state.highlighted.flatMap((group, index) => {
    const lines = group.filter((leaf) => edges.has(leaf)).flatMap((leaf, k) => {
      const edge = edges.get(leaf)!;
      const [from, to] = [boxes.get(edge.from), boxes.get(edge.to)];
      if (!from || !to) return [];
      const { x, y, dx, dy } = segment(from, to);
      return [mark({ type: edge.directed ? "arrow" : "line", id: `${MARK_PREFIX}edge-${index}-${k}`, x, y, points: [[0, 0], [dx, dy]], strokeColor: ACCENT, strokeWidth: 6 })];
    });
    const rest = group.filter((leaf) => !edges.has(leaf)).map((leaf) => boxes.get(leaf)).filter((box): box is Box => box !== undefined);
    return [...outline(rest, undefined, String(index)), ...lines];
  });
  const rows = new Map<string, number>();
  state.tags.forEach((tag, index) => {
    const box = boxes.get(tag.part);
    if (!box) return;
    const row = rows.get(tag.part) ?? 0;
    rows.set(tag.part, row + 1);
    marks.push(...tagMarks(box, tag.text, row, treeNodes.has(tag.part), String(index)));
  });
  return { shapes: shapes as unknown as Skeleton[], marks };
}
