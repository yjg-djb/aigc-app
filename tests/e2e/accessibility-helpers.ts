import { expect, type Page } from "@playwright/test";
import axe from "axe-core";

type AxeViolation = {
  id:string;
  impact:string | null;
  help:string;
  nodes:Array<{ target:string[];failureSummary?:string }>;
};

export async function expectNoSeriousAccessibilityViolations(page:Page) {
  await page.addScriptTag({ content:axe.source });
  const violations = await page.evaluate(async () => {
    const axeRuntime = (window as typeof window & {
      axe:{
        run:(root:Document, options:unknown)=>Promise<{violations:AxeViolation[]}>;
      };
    }).axe;
    const result = await axeRuntime.run(document, {
      runOnly:{
        type:"tag",
        values:["wcag2a","wcag2aa","wcag21a","wcag21aa"],
      },
      resultTypes:["violations"],
    });
    return result.violations;
  });
  const serious = violations.filter(violation => (
    violation.impact === "critical" || violation.impact === "serious"
  ));
  expect(serious.map(violation => ({
    id:violation.id,
    impact:violation.impact,
    help:violation.help,
    targets:violation.nodes.slice(0, 5).map(node => node.target.join(" ")),
    summaries:violation.nodes.slice(0, 5).map(node => node.failureSummary || ""),
  }))).toEqual([]);
}

export async function expectNoHorizontalPageOverflow(page:Page) {
  const dimensions = await page.evaluate(() => {
    const root = document.documentElement;
    const body = document.body;
    return {
      viewportWidth:window.innerWidth,
      documentWidth:Math.max(
        root.scrollWidth,
        root.offsetWidth,
        body?.scrollWidth || 0,
        body?.offsetWidth || 0,
      ),
    };
  });
  expect(dimensions.documentWidth).toBeLessThanOrEqual(dimensions.viewportWidth + 1);
}
