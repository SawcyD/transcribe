import type { convertToExcalidrawElements } from "@excalidraw/excalidraw";
import type { Frame } from "./BinarySearchPanel";

type Skeleton = NonNullable<Parameters<typeof convertToExcalidrawElements>[0]>[number];

/** Every visualizer shape's id starts with this, so it can be redrawn or removed without touching the learner's drawing. */
export const VIZ_PREFIX = "bsviz-";

const CELL = 120;
const HEIGHT = 72;
const GREY = "#e9ecef";
const MID = "#d0bfff";
const INK = "#1e1e1e";
const ACCENT = "#6741d9";

/** The board for one frame: indexed cells, low/mid/high arrows and labels, and the result. */
export function frameSkeletons(frame: Frame): Skeleton[] {
  const { nums, step } = frame;
  if (nums.length === 0) return [];
  const shapes: Skeleton[] = [];
  const x0 = 0;
  const y0 = 0;
  const discarded = (index: number) => step?.discarded.some(([from, to]) => index >= from && index <= to) ?? false;
  nums.forEach((value, index) => {
    const x = x0 + index * CELL;
    shapes.push({ type: "text", id: `${VIZ_PREFIX}index-${index}`, x: x + CELL / 2 - 6, y: y0 - 34, text: String(index), fontSize: 20, strokeColor: INK });
    shapes.push({
      type: "rectangle",
      id: `${VIZ_PREFIX}cell-${index}`,
      x,
      y: y0,
      width: CELL,
      height: HEIGHT,
      backgroundColor: step?.mid === index ? MID : discarded(index) ? GREY : "#ffffff",
      fillStyle: "solid",
      strokeColor: step?.mid === index ? ACCENT : INK,
      strokeWidth: step?.mid === index ? 4 : 2,
      label: { text: String(value), fontSize: 28, strokeColor: discarded(index) ? "#868e96" : INK },
    });
  });
  if (step) {
    // One pointer per name; pointers on the same cell stack downwards.
    const pointers: [string, number][] = [
      ["low", step.low],
      ["mid", step.mid],
      ["high", step.high],
    ];
    const used = new Map<number, number>();
    for (const [name, index] of pointers) {
      if (index < 0 || index >= nums.length) continue;
      const row = used.get(index) ?? 0;
      used.set(index, row + 1);
      const x = x0 + index * CELL + CELL / 2;
      const top = y0 + HEIGHT + 12 + row * 110;
      shapes.push({ type: "arrow", id: `${VIZ_PREFIX}arrow-${name}`, x, y: top + 44, points: [[0, 0], [0, -40]], strokeColor: ACCENT, strokeWidth: 2 });
      shapes.push({
        type: "rectangle",
        id: `${VIZ_PREFIX}tag-${name}`,
        x: x - 34,
        y: top + 48,
        width: 68,
        height: 30,
        backgroundColor: "#e5dbff",
        fillStyle: "solid",
        strokeColor: ACCENT,
        roundness: { type: 3 },
        label: { text: name, fontSize: 18 },
      });
      shapes.push({ type: "text", id: `${VIZ_PREFIX}value-${name}`, x: x - 46, y: top + 82, text: `index = ${index}\nvalue = ${nums[index]}`, fontSize: 16, strokeColor: INK });
    }
  }
  const banner = frame.error ?? resultText(frame);
  if (banner) {
    const width = Math.max(nums.length * CELL * 0.75, 320);
    shapes.push({
      type: "rectangle",
      id: `${VIZ_PREFIX}result`,
      x: x0 + (nums.length * CELL - width) / 2,
      y: y0 + HEIGHT + 230,
      width,
      height: 60,
      backgroundColor: frame.error ? "#ffe3e3" : "#f3f0ff",
      fillStyle: "solid",
      strokeColor: frame.error ? "#e03131" : ACCENT,
      roundness: { type: 3 },
      label: { text: banner, fontSize: 22 },
    });
  }
  return shapes;
}

function resultText({ step, target, nums }: Frame): string | null {
  if (step?.result === undefined) return null;
  if (step.result < 0) return `${target} isn't in the list · return -1`;
  const found = nums[step.result];
  return found === undefined ? `returned ${step.result}, which isn't an index of this list` : `${found} = ${target} · Found at index ${step.result}`;
}
