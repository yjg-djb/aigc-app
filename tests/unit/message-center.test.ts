import { describe, expect, it, vi } from "vitest";
import { inboxCursor, inboxQuery, messageKey, messageTarget, messageText, notificationCategory, notificationTarget } from "../../server/context/message-center.ts";
import { decodeSummary, decodeMessages, decodeInbox } from "../../apps/mobile/src/shared/messages/messageCenterDecoder.ts";
import { createMessageCenterRepository } from "../../apps/mobile/src/shared/messages/messageCenterRepository.ts";
import { mergeConversationPage } from "../../apps/mobile/src/shared/messages/conversationContinuity.ts";
import type { MobileApiClient } from "../../apps/mobile/src/platform/network/apiClient.ts";
import { createLoginNavigation, routeRequiresLogin } from "../../apps/mobile/src/platform/navigation/loginNavigation.ts";
const id='11000000-0000-4000-8000-000000000001', other='11000000-0000-4000-8000-000000000002', key='11000000-0000-4000-8000-000000000003', date='2026-11-06T12:30:00.123Z';
const msg=(sequence:number)=>({id:`11000000-0000-4000-8000-${String(sequence).padStart(12,'0')}`,conversationId:id,sequence,mine:true,body:'真实消息',createdAt:date});
describe('message contracts',()=>{
  it('validates bounded text and matching idempotency headers',()=>{
    expect(messageText('  你好\n世界  ')).toBe('你好\n世界');expect(messageText('🦋'.repeat(1000))).toHaveLength(2000);
    expect(()=>messageText('a'.repeat(1001))).toThrow();expect(()=>messageText('\u0000')).toThrow();
    expect(messageKey({idempotency_key:key},key)).toBe(key);expect(()=>messageKey({idempotency_key:key},id)).toThrow();
  });
  it('binds pagination to account and category and keeps timestamp precision',()=>{
    const cursor=inboxCursor(id,'interaction','2026-11-06T12:00:00.123456Z',`n:${key}`);
    expect(inboxQuery(new URLSearchParams({filter:'interaction',cursor}),id).cursor?.at).toBe('2026-11-06T12:00:00.123456Z');
    expect(()=>inboxQuery(new URLSearchParams({filter:'all',cursor}),id)).toThrow();expect(()=>inboxQuery(new URLSearchParams({filter:'interaction',cursor}),other)).toThrow();
    expect(()=>inboxQuery(new URLSearchParams({limit:'501'}),id)).toThrow();
  });
  it('uses typed IDs and categories instead of guessing from notification text',()=>{
    expect(notificationCategory('content_reply')).toBe('interaction');expect(notificationCategory('custom-admin-text')).toBe('notification');
    expect(notificationTarget('order',{order_id:id})).toEqual({kind:'order',id});
    expect(notificationTarget('after_sale',{after_sale_id:id,order_id:other})).toEqual({kind:'after-sale',id});
    expect(notificationTarget('system',{url:'javascript:alert(1)'})).toBeNull();
    expect(()=>messageTarget({kind:'url',id})).toThrow();
  });
  it('rejects contradictory totals, duplicate items and unordered message positions',()=>{
    expect(()=>decodeSummary({total:2,conversation:0,interaction:1,notification:0})).toThrow();
    expect(()=>decodeMessages({items:[msg(2),msg(1)],throughSequence:1,nextBefore:null})).toThrow();
    expect(()=>decodeMessages({items:[msg(1)],throughSequence:9,nextBefore:null})).toThrow();
    const item={id,kind:'conversation',category:'conversation',title:'会话',preview:'消息',role:'客户',unread:1,updatedAt:date};
    expect(()=>decodeInbox({items:[item,item],nextCursor:null,summary:{total:1,conversation:1,interaction:0,notification:0}})).toThrow();
  });
  it('merges duplicate pages, keeps older history and does not conceal a reconnect gap',()=>{
    const previous={items:[msg(4),msg(5)],nextBefore:4,throughSequence:5};
    expect(mergeConversationPage(previous,{items:[msg(5),msg(6)],nextBefore:5,throughSequence:6}).items.map(m=>m.sequence)).toEqual([4,5,6]);
    expect(mergeConversationPage(previous,{items:[msg(1),msg(2),msg(3)],nextBefore:null,throughSequence:3},true)).toMatchObject({nextBefore:null,throughSequence:5});
    expect(mergeConversationPage(previous,{items:[msg(50)],nextBefore:50,throughSequence:50}).items).toEqual([msg(50)]);
  });
  it('requires both the matching write receipt and an authoritative GET before confirming a send',async()=>{
    const requestWithMetadata=vi.fn().mockResolvedValueOnce({data:msg(1),status:200,requestId:'message-request',idempotencyKey:key,idempotencyReplayed:false}).mockResolvedValueOnce({data:msg(1),status:200,requestId:'message-authority'});
    const repo=createMessageCenterRepository({request:vi.fn(),requestWithMetadata} as MobileApiClient,'synthetic-message-session');
    expect((await repo.send(id,'真实消息',key)).id).toBe(id);
    expect(requestWithMetadata.mock.calls.map(call=>call[0])).toEqual([`/api/messages/conversations/${id}/messages`,`/api/messages/conversations/${id}/messages/${id}`]);
    expect(requestWithMetadata.mock.calls[0]![1]).toMatchObject({expectedSessionBinding:'synthetic-message-session',idempotencyKey:key});
  });
  it.each(['wrong-key','wrong-body','wrong-authority'])('never accepts %s as a sent message',async kind=>{
    const requestWithMetadata=vi.fn().mockResolvedValueOnce({data:{...msg(1),body:kind==='wrong-body'?'other':'真实消息'},status:200,requestId:'message-request',idempotencyKey:kind==='wrong-key'?other:key,idempotencyReplayed:false})
      .mockResolvedValueOnce({data:{...msg(1),conversationId:other},status:200,requestId:'message-authority'});
    const repo=createMessageCenterRepository({request:vi.fn(),requestWithMetadata} as MobileApiClient,'synthetic-message-session');
    await expect(repo.send(id,'真实消息',key)).rejects.toMatchObject({kind:'protocol'});
  });
  it('clears private message selections across login and protects every message route',()=>{
    for(const route of ['message-conversation','message-notice','message-context','message-generation'] as const)expect(routeRequiresLogin(route)).toBe(true);
    const login=createLoginNavigation();login.remember({entry:'discover',routes:[{route:'profile-messages'},{route:'message-conversation',id}]},null);
    expect(login.consume('authenticated','fresh-session')?.routes).toEqual([{route:'profile-messages'}]);
  });
});
