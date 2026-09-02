import { act,renderHook } from "@testing-library/react";
import { describe,expect,it,vi } from "vitest";

import { useOrderActionIntent } from "../../src/app/features/orders/useOrderActionIntent";

describe("useOrderActionIntent",()=>{
  it("retains an ambiguous intent and clears only its verified receipt",()=>{
    const first="93000000-0000-4000-8000-000000000001",second="93000000-0000-4000-8000-000000000002",third="93000000-0000-4000-8000-000000000003";
    const randomUUID=vi.spyOn(crypto,"randomUUID").mockReturnValueOnce(first).mockReturnValueOnce(second).mockReturnValueOnce(third);
    const {result}=renderHook(()=>useOrderActionIntent());
    let retained="",changed="";
    act(()=>{retained=result.current.keyFor("same-command");});
    act(()=>{expect(result.current.keyFor("same-command")).toBe(retained);});
    act(()=>{changed=result.current.keyFor("changed-command");});
    expect(changed).toBe(second);
    act(()=>{result.current.confirm(first);});
    act(()=>{expect(result.current.keyFor("changed-command")).toBe(second);});
    act(()=>{result.current.confirm(second);});
    act(()=>{expect(result.current.keyFor("changed-command")).toBe(third);});
    expect(randomUUID).toHaveBeenCalledTimes(3);
  });
});
