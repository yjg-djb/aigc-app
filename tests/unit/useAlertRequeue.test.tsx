import { act,renderHook } from "@testing-library/react";
import { afterEach,describe,expect,it,vi } from "vitest";

const requeueAlertDelivery=vi.hoisted(()=>vi.fn());
vi.mock("../../src/app/features/admin/api",()=>({requeueAlertDelivery}));

import { useAlertRequeue } from "../../src/app/features/admin/useAlertRequeue";

describe("alert requeue caller intent",()=>{
  afterEach(()=>vi.restoreAllMocks());

  it("retains one caller key after an uncertain failure and clears it only after a verified receipt",async()=>{const idempotencyKey="b5000000-0000-4000-8000-000000000006",item={id:"b5000000-0000-4000-8000-000000000005",updatedAt:"2026-09-01T00:00:00.000Z"},load=vi.fn().mockResolvedValue(undefined),setNotice=vi.fn(),randomUUID=vi.spyOn(crypto,"randomUUID").mockReturnValue(idempotencyKey),{result}=renderHook(()=>useAlertRequeue(load,setNotice));requeueAlertDelivery.mockRejectedValueOnce(new Error("receipt unavailable")).mockResolvedValueOnce({id:item.id,status:"queued"});await act(async()=>{await result.current.retry(item);});expect(setNotice).toHaveBeenLastCalledWith("receipt unavailable");await act(async()=>{await result.current.retry(item);});expect(requeueAlertDelivery).toHaveBeenNthCalledWith(1,item.id,item.updatedAt,idempotencyKey);expect(requeueAlertDelivery).toHaveBeenNthCalledWith(2,item.id,item.updatedAt,idempotencyKey);expect(randomUUID).toHaveBeenCalledTimes(1);expect(load).toHaveBeenCalledTimes(1);expect(result.current.busyIntent).toBeNull();});
});
