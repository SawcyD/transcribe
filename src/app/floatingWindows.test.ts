/// <reference types="node" />
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** Every pop-up window must skip the main window's loading screen, or it stays stuck on "Getting your voice ready". */
describe("floating windows", () => {
  it("never show the main window's splash", () => {
    const html = readFileSync("index.html", "utf8");
    const pattern = /if \((\/.*\/)\.test\(location\.hash\)\)/.exec(html)?.[1];
    expect(pattern).toBeDefined();
    const floating = new RegExp(pattern!.slice(1, -1));
    const config = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8")) as { app: { windows: { label: string; url?: string }[] } };
    const popUps = config.app.windows.filter((window) => window.label !== "main");
    expect(popUps.length).toBeGreaterThan(5);
    for (const window of popUps) {
      const hash = `#${(window.url ?? "").split("#")[1] ?? ""}`;
      expect(floating.test(hash), `${window.label} (${hash})`).toBe(true);
    }
  });
});
