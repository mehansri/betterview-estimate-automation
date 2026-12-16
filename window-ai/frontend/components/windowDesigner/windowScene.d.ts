// Types for the website's windowScene.js (copied by utils/sync_window_designer.py): the 3D picture itself.
import type { Design, FrameId } from "./windowOptions";

export type SceneView = "outside" | "inside" | "cut" | "line" | "see" | "layers" | "brk";
export type ScenePoint = { key: string; x: number; y: number };
export type WindowScene = {
  set(design: Design, line: FrameId[]): void;
  view(view: SceneView): void;
  open(state: number): void;
  roam(on: boolean): void;
  pad(top: number, bottom: number): void;
  tap(fn: () => void): void;
  dispose(): void;
};
export function createWindowScene(canvas: HTMLCanvasElement, options?: { onDraw?: (points: ScenePoint[]) => void }): WindowScene;
