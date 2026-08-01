import { cleanup,render,screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach,describe,expect,it } from "vitest";

import { PlatformMarketOperationsPage } from "../../src/app/components/PlatformMarketOperationsPage";

afterEach(cleanup);

describe("platform market operations",()=>{
  it("shows version evidence but hides platform writes from read-only roles",()=>{
    render(<PlatformMarketOperationsPage onBack={()=>undefined} presentationDemo canManage={false} canPublish={false}/>);
    expect(screen.getByRole("heading",{ name:"市场运营" })).toBeInTheDocument();
    expect(screen.getByText("夏季灵感市场")).toBeInTheDocument();
    expect(screen.queryByRole("button",{ name:/新草稿/u })).not.toBeInTheDocument();
    expect(screen.queryByRole("button",{ name:"撤回线上版本" })).not.toBeInTheDocument();
  });

  it("supports draft creation, preview and audited save in demo mode",async()=>{
    const user=userEvent.setup();
    render(<PlatformMarketOperationsPage onBack={()=>undefined} presentationDemo canManage canPublish/>);
    await user.click(screen.getByRole("button",{ name:/新草稿/u }));
    await user.click(screen.getByRole("button",{ name:"预览" }));
    expect(screen.getByText("PUBLIC MARKET PREVIEW")).toBeInTheDocument();
    await user.click(screen.getByRole("button",{ name:"返回编辑" }));
    await user.click(screen.getByRole("button",{ name:"保存草稿" }));
    expect(await screen.findByText("草稿已保存，发布前可继续预览和调整")).toBeInTheDocument();
  });

  it("previews an immutable published version without entering edit mode",async()=>{
    const user=userEvent.setup();
    render(<PlatformMarketOperationsPage onBack={()=>undefined} presentationDemo canManage canPublish/>);
    await user.click(screen.getByRole("button",{ name:"预览" }));
    expect(screen.getByText("PUBLIC MARKET PREVIEW")).toBeInTheDocument();
    expect(screen.queryByText("编辑草稿")).not.toBeInTheDocument();
  });
});
