import { expect,type Page } from "@playwright/test";
import axe from "axe-core";

type AxeViolation={id:string;impact:string|null;help:string;nodes:Array<{target:string[]}>};

export async function expectNoSeriousAccessibilityViolations(page:Page){
  await page.addScriptTag({content:axe.source});
  const violations=await page.evaluate(async()=>{
    const runtime=(window as typeof window&{axe:{run:(root:Document,options:unknown)=>Promise<{violations:AxeViolation[]}>}}).axe;
    return (await runtime.run(document,{runOnly:{type:"tag",values:["wcag2a","wcag2aa","wcag21a","wcag21aa"]},resultTypes:["violations"]})).violations;
  });
  expect(violations.filter(item=>item.impact==="critical"||item.impact==="serious").map(item=>({id:item.id,impact:item.impact,help:item.help,targets:item.nodes.slice(0,5).map(node=>node.target.join(" "))}))).toEqual([]);
}

export async function expectNoHorizontalPageOverflow(page:Page){
  const dimensions=await page.evaluate(()=>({viewportWidth:window.innerWidth,documentWidth:Math.max(document.documentElement.scrollWidth,document.documentElement.offsetWidth,document.body?.scrollWidth||0,document.body?.offsetWidth||0)}));
  expect(dimensions.documentWidth).toBeLessThanOrEqual(dimensions.viewportWidth+1);
}
