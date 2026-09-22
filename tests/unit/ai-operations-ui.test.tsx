import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AiOperationsSettings } from "../../src/app/features/management/AiOperationsSettings";
const request=vi.hoisted(()=>vi.fn());
vi.mock("../../src/app/services/httpClient",()=>({apiRequest:request}));
const value={available:true,settings:{enabled:false,dialogue_limit:10000,image_limit:1000,vision_limit:5000,review_limit:5000,alert_percent:80,version:1,updated_at:"2026-09-22T00:00:00Z"},bound_capabilities:["dialogue","image","vision","review"],usage:[],month:"2026-09",timezone:"Asia/Shanghai",checked_at:"2026-09-22T00:00:00Z"};
afterEach(()=>{cleanup();vi.resetAllMocks();});
it("does not show uninstalled settings as effective or offer save controls",async()=>{
  request.mockResolvedValue({available:false,message:"尚未部署，设置未生效"});render(<AiOperationsSettings canManage/>);
  expect(await screen.findByRole("status")).toHaveTextContent("未生效");expect(screen.queryByRole("button",{name:"保存设置"})).toBeNull();
});
it("separates reserved calls from bills and hides mutations from readers",async()=>{
  request.mockResolvedValue({...value,usage:[{capability:"image",reserved_calls:900,last_reserved_at:"2026-09-22T00:00:00Z"}]});render(<AiOperationsSettings canManage={false}/>);
  expect(await screen.findByText("900 / 1,000 次")).toBeTruthy();expect(screen.getByText(/已达告警线/)).toBeTruthy();expect(screen.getByText(/不是作品数或供应商账单/)).toBeTruthy();expect(screen.queryByRole("spinbutton")).toBeNull();
});
it("retains the same mutation key after lost readback and announces success only after reread",async()=>{
  let patches=0;
  request.mockImplementation(async(_path,options)=>{if(options?.method==="PATCH"){patches++;return{};}if(patches===1)throw Error("回读连接失败");return patches>1?{...value,settings:{...value.settings,version:2,image_limit:2000}}:value;});
  render(<AiOperationsSettings canManage/>);fireEvent.change(await screen.findByLabelText("图片生成每月上限（次）"),{target:{value:"2000"}});
  fireEvent.change(screen.getByLabelText("变更原因"),{target:{value:"内部体验调整上限"}});fireEvent.click(screen.getByRole("button",{name:"保存设置"}));
  expect(await screen.findByRole("alert")).toHaveTextContent("回读连接失败");expect(screen.queryByText(/设置已保存并重新读取/)).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"保存设置"}));await waitFor(()=>expect(screen.getByRole("status")).toHaveTextContent("设置已保存并重新读取"));
  const calls=request.mock.calls.filter(([,options])=>options?.method==="PATCH");expect(calls).toHaveLength(2);expect(calls[0]![1].body).toBe(calls[1]![1].body);
});
