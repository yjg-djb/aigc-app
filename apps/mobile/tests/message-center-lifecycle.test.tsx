import { StrictMode, useLayoutEffect } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMobileApiClient, type MobileApiClient } from '../src/platform/network/apiClient.ts';
import { MessageCenterProvider, useMessageCenter, useMessageUnread } from '../src/features/messages/MessageCenterProvider.tsx';
import { ConversationScreen } from '../src/features/messages/ConversationScreen.tsx';
import { MessageCenterScreen } from '../src/features/messages/MessageCenterScreen.tsx';
import { MessageCommentReply } from '../src/features/messages/MessageCommentReply.tsx';
import { AppState, nativeEvents } from './native-test-boundary';
const boundary=vi.hoisted(()=>({request:vi.fn<MobileApiClient['request']>(),requestWithMetadata:vi.fn<MobileApiClient['requestWithMetadata']>(),session:{status:'authenticated',operation:null as string|null,sessionBinding:'synthetic-message-binding-account-a',accountRead:{status:'ready'},account:{profile:{accountStatus:'active'}}}}));
vi.mock('../src/shared/api/mobileApi.ts',()=>({mobileApi:boundary}));
vi.mock('../src/platform/auth/MobileSessionProvider.tsx',()=>({useMobileSession:()=>boundary.session}));
vi.mock('../src/shared/ui/OutlineIcon.tsx',()=>({OutlineIcon:()=>null}));
vi.mock('../src/shared/ui/RemoteImage.tsx',()=>({RemoteImage:()=>null}));
const id='12000000-0000-4000-8000-000000000001', peer='12000000-0000-4000-8000-000000000002', messageId='12000000-0000-4000-8000-000000000003',date='2026-11-06T12:30:00.123Z';
let total=8, failSummary=false, failExactRead=false, stored=false, commentModeration='active';
const message={id:messageId,conversationId:id,sequence:1,mine:true,body:'我想调整袖口',createdAt:date};
const receipts=new Set<string>();
type Fetch=(input:RequestInfo|URL,init?:RequestInit)=>Promise<Response>;
const fetcher=vi.fn<Fetch>();
const respond:Fetch=async(url,init)=>{
  const path=new URL(String(url)).pathname,key=new Headers(init?.headers).get('Idempotency-Key');
  let value:unknown,status=200;
  if(path.endsWith('/summary')) {status=failSummary?503:200;value=failSummary?{message:'同步失败',code:'MESSAGE_READ_FAILED'}:{total,conversation:total,interaction:0,notification:0};}
  else if(path.endsWith('/inbox'))value={items:[],nextCursor:null,summary:{total,conversation:total,interaction:0,notification:0}};
  else if(path.endsWith('/read-all')){if(!receipts.has(key??''))total=0;value={read:true};}
  else if(path.endsWith(`/conversations/${id}`))value={id,peer:{id:peer,name:'林间设计',role:'creator'},context:null,contextUnavailable:true,canSend:true};
  else if(path.endsWith('/messages')&&init?.method==='POST'){stored=true;value=message;}
  else if(path.endsWith(`/messages/${messageId}`)){if(failExactRead){status=503;value={code:'SYNTHETIC_READ_FAILURE',message:'读取未确认'};}else value=message;}
  else if(path.endsWith('/messages'))value={items:stored?[message]:[],nextBefore:null,throughSequence:stored?1:0};
  else if(path.endsWith('/read'))value={id,throughSequence:1};
  else if(path.endsWith('/comments')&&init?.method==='POST') {status=201;value={id:messageId,creation_id:id,parent_id:peer,author:{id,name:'我',avatar_url:null},body:'可以调整',moderation_status:commentModeration,presentation_state:commentModeration,viewer_can_delete:true,created_at:date};}
  else if(path.endsWith('/context'))value={target:{kind:'content',id,commentId:messageId},title:'作品',imageUrl:null,contacts:[],comment:{id:messageId,body:'可以调整',authorName:'我',status:commentModeration}};
  else throw Error('Unexpected test endpoint '+path);
  const replayed=key?receipts.has(key):false;if(key)receipts.add(key);
  return new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json','X-Request-Id':'synthetic-message-request',...(key?{'X-Idempotency-Key':key,'X-Idempotency-Replayed':String(replayed)}:{})}});
};
const flush=()=>act(async()=>{for(let i=0;i<100;i++)await Promise.resolve();});
let observed:ReturnType<typeof useMessageCenter>|null=null;
function Probe(){const center=useMessageCenter(),unread=useMessageUnread();useLayoutEffect(()=>{observed=center;});return <output>{unread.label}</output>;}
function tree(page:'chat'|'inbox'|'none'='none'){return <StrictMode><MessageCenterProvider key={boundary.session.sessionBinding}><Probe/><Probe/>{page==='chat'?<ConversationScreen id={id} onBack={()=>{}} onOpenTarget={()=>{}}/>:page==='inbox'?<MessageCenterScreen onBack={()=>{}} onOpen={()=>{}}/>:null}</MessageCenterProvider></StrictMode>;}
beforeEach(()=>{
  vi.useFakeTimers();total=8;failSummary=false;failExactRead=false;stored=false;commentModeration='active';receipts.clear();observed=null;
  boundary.session.sessionBinding='synthetic-message-binding-account-a';boundary.session.status='authenticated';boundary.session.operation=null;AppState.currentState='active';
  fetcher.mockReset().mockImplementation(respond);
  const client=createMobileApiClient({configuration:{status:'configured',baseUrl:'https://synthetic.invalid',timeoutMs:12000},metadata:{platform:'android',version:'message-test'},sessionProvider:{readAccessSession:async()=>({accessToken:'synthetic-only',sessionBinding:boundary.session.sessionBinding}),recoverAccessSession:async()=>null},fetchImplementation:fetcher});
  boundary.request.mockReset().mockImplementation(client.request);boundary.requestWithMetadata.mockReset().mockImplementation(client.requestWithMetadata);
});
afterEach(()=>{cleanup();expect(nativeEvents.activity.size).toBe(0);vi.useRealTimers();});

it('shares one count across two entries and shows unknown, not zero, when reading fails',async()=>{
  render(tree());await flush();expect(screen.getAllByText('消息，8 条未读消息')).toHaveLength(2);
  failSummary=true;await act(async()=>{await observed!.refresh();});await flush();expect(screen.getAllByText('消息，未读数量暂未同步')).toHaveLength(2);expect(screen.queryByText('消息，无未读消息')).toBeNull();
});
it('stops polling in the background and re-reads the authoritative count on return',async()=>{
  render(tree());await flush();fetcher.mockClear();
  act(()=>{AppState.currentState='background';nativeEvents.activity.forEach(fn=>fn('background'));});await flush();
  await act(async()=>{await vi.advanceTimersByTimeAsync(45000);});expect(fetcher).not.toHaveBeenCalled();
  total=3;act(()=>{AppState.currentState='active';nativeEvents.activity.forEach(fn=>fn('active'));});await flush();expect(screen.getAllByText('消息，3 条未读消息')).toHaveLength(2);
});
it('clears counts and unsent payloads when the account-owned subtree changes',async()=>{
  const view=render(tree());await flush();act(()=>observed!.setPending(id,{key:messageId,body:'前账号私信',status:'unconfirmed'}));
  total=0;boundary.session.sessionBinding='synthetic-message-binding-account-b';view.rerender(tree());await flush();expect(observed!.pending).toEqual({});expect(screen.getAllByText('消息，无未读消息')).toHaveLength(2);
});
it('does not display successful sending until exact-message verification; retry preserves its key',async()=>{
  render(tree('chat'));await flush();failExactRead=true;
  fireEvent.change(screen.getByLabelText('消息内容'),{target:{value:message.body}});fireEvent.click(screen.getByRole('button',{name:'发送'}));await flush();
  expect(observed!.pending[id]?.status).toBe('unconfirmed');expect(screen.queryByText(message.body)).toBeNull();
  const firstKey=fetcher.mock.calls.find(([,init])=>init?.method==='POST')![1]!.headers;
  failExactRead=false;fireEvent.click(screen.getByRole('button',{name:'重试发送'}));await flush();
  const writes=fetcher.mock.calls.filter(([,init])=>init?.method==='POST');expect(writes).toHaveLength(2);
  expect(new Headers(writes[1]![1]?.headers).get('Idempotency-Key')).toBe(new Headers(firstKey).get('Idempotency-Key'));
  expect(observed!.pending[id]).toBeUndefined();expect(screen.getAllByText(message.body)).toHaveLength(1);
});
it('keeps an uncertain send available after leaving and reopening the conversation',async()=>{
  const view=render(tree('chat'));await flush();failExactRead=true;
  fireEvent.change(screen.getByLabelText('消息内容'),{target:{value:message.body}});fireEvent.click(screen.getByRole('button',{name:'发送'}));await flush();const key=observed!.pending[id]!.key;
  view.rerender(tree());await flush();view.rerender(tree('chat'));await flush();expect(observed!.pending[id]?.key).toBe(key);expect(screen.getByRole('button',{name:'重试发送'})).toBeTruthy();
});
it('all-read updates both entry badges through the server, not a local count assignment',async()=>{
  render(tree('inbox'));await flush();fireEvent.click(screen.getByRole('button',{name:'全部已读'}));await flush();
  expect(fetcher.mock.calls.filter(([,init])=>init?.method==='PATCH')).toHaveLength(1);expect(screen.getAllByText('消息，无未读消息')).toHaveLength(2);
});
it('does not mark racing incoming messages read until the contiguous page has loaded',async()=>{
  let release!:()=>void;
  const gate=new Promise<void>(yes=>{release=yes;}), sent={...message,sequence:3};
  fetcher.mockImplementation(async(url,init)=>{
    const path=new URL(String(url)).pathname,key=new Headers(init?.headers).get('Idempotency-Key');
    let value:unknown;
    if(path.endsWith('/messages')&&init?.method==='POST'){stored=true;value=sent;}
    else if(path.endsWith(`/messages/${messageId}`))value=sent;
    else if(path.endsWith('/messages')&&stored){await gate;value={items:[{...sent,id:peer,sequence:1,mine:false,body:'先到消息'},{...sent,id,sequence:2,mine:false,body:'同时到达'},sent],nextBefore:null,throughSequence:3};}
    else if(path.endsWith('/read'))value={id,throughSequence:3};
    else return respond(url,init);
    return new Response(JSON.stringify(value),{status:200,headers:{'Content-Type':'application/json','X-Request-Id':'synthetic-race-request',...(key?{'X-Idempotency-Key':key,'X-Idempotency-Replayed':'false'}:{})}});
  });
  render(tree('chat'));await flush();fireEvent.change(screen.getByLabelText('消息内容'),{target:{value:message.body}});fireEvent.click(screen.getByRole('button',{name:'发送'}));await flush();
  expect(fetcher.mock.calls.filter(([,init])=>init?.method==='PATCH')).toHaveLength(0);
  release();await flush();expect(screen.getByText('同时到达')).toBeTruthy();
  expect(fetcher.mock.calls.filter(([,init])=>init?.method==='PATCH').map(([,init])=>JSON.parse(String(init?.body)).throughSequence)).toEqual([3]);
});
it.each(['active','reviewing'])('replies to the precise comment and confirms its authoritative %s state',async status=>{
  commentModeration=status;
  render(<MessageCenterProvider><MessageCommentReply context={{target:{kind:'content',id,commentId:peer},title:'作品',imageUrl:null,contacts:[],comment:{id:peer,body:'可以改吗',authorName:'客户',status:'active'}}}/></MessageCenterProvider>);
  await flush();fireEvent.change(screen.getByLabelText('回复这条评论…'),{target:{value:'可以调整'}});fireEvent.click(screen.getByRole('button',{name:'发送'}));await flush();
  const write=fetcher.mock.calls.find(([,init])=>init?.method==='POST');expect(JSON.parse(String(write?.[1]?.body))).toMatchObject({parent_id:peer,body:'可以调整'});
  expect(screen.getByText(status==='active'?'回复已发布':'回复已提交，审核通过后展示')).toBeTruthy();
  expect(fetcher.mock.calls.some(([url])=>String(url).includes(`comment_id=${messageId}`))).toBe(true);
});

it('gates empty initial load banner by 250ms and never flashes loading during 8s polling or background refresh once messages are displayed',async()=>{
  let releaseInitial!:()=>void;
  const initialGate=new Promise<void>(resolve=>{releaseInitial=resolve;});
  let firstPending=true;
  stored=true;
  fetcher.mockImplementation(async(url,init)=>{
    const path=new URL(String(url)).pathname;
    if(firstPending&&(path.endsWith(`/conversations/${id}`)||path.endsWith('/messages'))){
      await initialGate;
    }
    return respond(url,init);
  });
  render(tree('chat'));
  await flush();
  // Fast initial load (<250ms) shows no flashing loading banner.
  expect(screen.queryByText('正在加载消息…')).toBeNull();
  await act(async()=>{await vi.advanceTimersByTimeAsync(249);});
  expect(screen.queryByText('正在加载消息…')).toBeNull();
  await act(async()=>{await vi.advanceTimersByTimeAsync(1);});
  expect(screen.getByText('正在加载消息…')).toBeTruthy();

  firstPending=false;
  releaseInitial();
  await flush();
  expect(screen.queryByText('正在加载消息…')).toBeNull();
  expect(screen.getByText(message.body)).toBeTruthy();

  // Slow 8-second polling refresh must never show a loading banner or wipe displayed messages.
  let releasePoll!:()=>void;
  const pollGate=new Promise<void>(resolve=>{releasePoll=resolve;});
  fetcher.mockImplementation(async(url,init)=>{
    const path=new URL(String(url)).pathname;
    if(path.endsWith(`/conversations/${id}`)||path.endsWith('/messages')){
      await pollGate;
    }
    return respond(url,init);
  });
  await act(async()=>{await vi.advanceTimersByTimeAsync(8500);});
  expect(screen.queryByText('正在加载消息…')).toBeNull();
  expect(screen.getByText(message.body)).toBeTruthy();

  // Returning from background triggers a re-read via revision bump, yet retains thread and never flashes loading.
  act(()=>{AppState.currentState='background';nativeEvents.activity.forEach(fn=>fn('background'));});
  await flush();
  act(()=>{AppState.currentState='active';nativeEvents.activity.forEach(fn=>fn('active'));});
  await act(async()=>{await vi.advanceTimersByTimeAsync(400);});
  expect(screen.queryByText('正在加载消息…')).toBeNull();
  expect(screen.getByText(message.body)).toBeTruthy();
  releasePoll();
  await flush();
});
