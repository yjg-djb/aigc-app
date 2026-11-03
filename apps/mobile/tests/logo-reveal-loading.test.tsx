import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const motion = vi.hoisted(() => ({ reduced: false }));
vi.mock("../src/shared/accessibility/useReducedMotion.ts", () => ({ useReducedMotion: () => motion.reduced }));
import { LogoRevealLoading } from "../src/shared/ui/LogoRevealLoading.tsx";

afterEach(() => { cleanup(); motion.reduced = false; });

it("reveals the logo through three moving windows, and shows it whole and still with reduced motion", () => {
  const moving = render(<LogoRevealLoading label="正在加载内容" />);
  expect(moving.container.querySelectorAll("img")).toHaveLength(3);  // The solid reveal plus two soft leading edges.
  cleanup();
  motion.reduced = true;
  const still = render(<LogoRevealLoading label="正在加载内容" />);
  expect(still.container.querySelectorAll("img")).toHaveLength(1);
});
