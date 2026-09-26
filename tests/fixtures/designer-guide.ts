import type { AiGuideResult } from "../../server/context/ai-guide.ts";
export function designerResponse(text: string, id = "synthetic-response") {
  return { id, status: "completed", output: [{ type: "message", role: "assistant", status: "completed",
    content: [{ type: "output_text", text }] }] };
}
/** Controlled provider output for transport/state tests; not evidence of live design quality. */
export function designerGuide(color="灰色"):AiGuideResult {
  const prompt=`为雪场旅行设计一件${color}夹克，保留立领与袖口结构，以弧形拼接线表达山脊，不印文字。展示完整产品与真实织物细节。`;
  return {mode:"live",status:"ready_to_generate",reply:`保留立领、袖口和山脊拼接线，将主色设为${color}。`,nextQuestion:"",missingFields:[],
    brief:{theme:"山脊与雪场旅行",style:"克制的户外设计",colors:[color],personalization:["山脊记忆"],useCase:"雪场旅行",constraints:["保留立领和袖口","不印文字"],designElements:["弧形拼接线"]},
    concepts:[{id:"direction-1",title:"山脊",summary:"让经历转化为裁片线条",keywords:["拼接"],palette:[color],designMoves:["保留功能结构","以裁片线表达山脊"],generationPrompt:prompt}],generationPrompt:prompt};
}
