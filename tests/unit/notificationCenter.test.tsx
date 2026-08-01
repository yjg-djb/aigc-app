import { cleanup,render,screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach,describe,expect,it,vi } from "vitest";

const mocks=vi.hoisted(()=>({
  getNotificationPreferences:vi.fn(),listNotifications:vi.fn(),markNotificationsRead:vi.fn(),updateNotificationPreferences:vi.fn(),
}));
vi.mock("../../src/app/services/api/notifications",()=>mocks);

import { NotificationCenter } from "../../src/app/components/NotificationCenter";

afterEach(()=>{cleanup();Object.values(mocks).forEach(mock=>mock.mockReset());});

describe("NotificationCenter",()=>{
  it("supports demo filtering, bulk read and account preference controls",async()=>{
    const user=userEvent.setup();
    const onUnreadChange=vi.fn();
    const onOpenTarget=vi.fn();
    render(<NotificationCenter demo initialUnreadCount={3} onOpenTarget={onOpenTarget} onUnreadChange={onUnreadChange}/>);
    expect(screen.getByText("3 条未读消息")).toBeInTheDocument();
    await user.click(screen.getByRole("button",{ name:"互动" }));
    expect(screen.getByText("Zhang Wei 收藏了你的作品")).toBeInTheDocument();
    await user.click(screen.getByRole("button",{ name:/有人购买了你的作品/ }));
    expect(onOpenTarget).toHaveBeenCalledWith({ type:"product",resource_id:"4",comment_id:null });
    await user.click(screen.getByRole("button",{ name:"通知偏好" }));
    const follow=screen.getByRole("button",{ name:"新关注通知：有人关注你时提醒" });
    await user.click(follow);
    expect(follow).toHaveAttribute("aria-pressed","false");
    await user.click(screen.getByRole("button",{ name:"全部已读" }));
    expect(onUnreadChange).toHaveBeenCalledWith(0);
  });

  it("marks a real notification before opening its safe target",async()=>{
    const target={ type:"content" as const,resource_id:"11111111-1111-4111-8111-111111111111",comment_id:null };
    mocks.listNotifications.mockResolvedValue({ items:[{ id:"22222222-2222-4222-8222-222222222222",type:"content_like",category:"interaction",title:"有人喜欢了你的作品",body:"打开作品查看详情",is_read:false,created_at:new Date().toISOString(),target }],unread_count:1,next_cursor:null });
    mocks.markNotificationsRead.mockResolvedValue({ updated_count:1 });
    const onOpenTarget=vi.fn();
    const user=userEvent.setup();
    render(<NotificationCenter onOpenTarget={onOpenTarget} onUnreadChange={vi.fn()}/>);
    await user.click(await screen.findByRole("button",{ name:/有人喜欢了你的作品/ }));
    expect(mocks.markNotificationsRead).toHaveBeenCalledWith(["22222222-2222-4222-8222-222222222222"]);
    expect(onOpenTarget).toHaveBeenCalledWith(target);
  });
});
