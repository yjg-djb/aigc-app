import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';

const dependency=vi.hoisted(()=>({
 configuration:vi.fn(),resources:vi.fn(),
 runtime:{runAccountPhase:vi.fn(),runOnce:vi.fn(),status:vi.fn(),preflight:vi.fn(),repairCompletionRecords:vi.fn(),close:vi.fn()},
}));
vi.mock('../../ops/account-erasure-20261102/configuration.mjs',()=>({protectedConfiguration:dependency.configuration}));
vi.mock('../../server/candidates/account-erasure-resources.ts',()=>({createAccountErasureResources:dependency.resources}));
const request='11111111-1111-4111-a111-111111111111';
const savedArgv=process.argv,savedExitCode=process.exitCode;
beforeEach(()=>{
 vi.resetModules();vi.clearAllMocks();
 dependency.configuration.mockResolvedValue({executionApproved:true,resources:{format:'synthetic-cli-boundary-only'}});
 dependency.resources.mockResolvedValue(dependency.runtime);
 dependency.runtime.runAccountPhase.mockResolvedValue({status:'step_pending',nextCheckAt:'2026-11-03T00:00:00Z'});
 dependency.runtime.close.mockResolvedValue(undefined);
 vi.spyOn(console,'log').mockImplementation(()=>{});process.exitCode=undefined;
});
afterEach(()=>{process.argv=savedArgv;process.exitCode=savedExitCode;vi.restoreAllMocks();});
async function invoke(args){process.argv=['node','worker.mjs',...args];await import('../../ops/account-erasure-20261102/worker.mjs');}

describe('exact-request acceptance CLI boundary (protocol doubles; no real deletion)',()=>{
 it('runs only the approved exact request without unrelated claims or maintenance',async()=>{
  await invoke(['acceptance-once','--configuration','/protected/synthetic.json','--request',request]);
  expect(dependency.resources).toHaveBeenCalledWith({format:'synthetic-cli-boundary-only'},'normal',{onlyRequestId:request});
  expect(dependency.runtime.runAccountPhase).toHaveBeenCalledOnce();
  expect(dependency.runtime.runOnce).not.toHaveBeenCalled();expect(dependency.runtime.status).not.toHaveBeenCalled();
  expect(dependency.runtime.close).toHaveBeenCalledOnce();expect(process.exitCode).toBeUndefined();
 });
 it.each([
  ['acceptance-once','--configuration','/protected/synthetic.json'],
  ['acceptance-once','--configuration','/protected/synthetic.json','--request','not-a-request'],
  ['once','--configuration','/protected/synthetic.json','--request',request],
 ])('rejects missing, malformed, or misplaced scope before reading secrets: %j',async(...args)=>{
  await invoke(args);expect(process.exitCode).toBe(1);
  expect(dependency.configuration).not.toHaveBeenCalled();expect(dependency.resources).not.toHaveBeenCalled();
 });
 it('requires execution approval before creating resources',async()=>{
  dependency.configuration.mockResolvedValue({executionApproved:false,resources:{format:'synthetic-cli-boundary-only'}});
  await invoke(['acceptance-once','--configuration','/protected/synthetic.json','--request',request]);
  expect(process.exitCode).toBe(1);expect(dependency.resources).not.toHaveBeenCalled();
 });
 it('surfaces uncertainty and closes resources instead of retrying or declaring completion',async()=>{
  dependency.runtime.runAccountPhase.mockResolvedValue({status:'attention_required'});
  await invoke(['acceptance-once','--configuration','/protected/synthetic.json','--request',request]);
  expect(process.exitCode).toBe(2);expect(dependency.runtime.runAccountPhase).toHaveBeenCalledOnce();
  expect(dependency.runtime.close).toHaveBeenCalledOnce();expect(dependency.runtime.runOnce).not.toHaveBeenCalled();
 });
});
