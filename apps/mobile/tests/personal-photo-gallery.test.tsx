import { beforeEach, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
const f = vi.hoisted(() => ({ pick: vi.fn(), read: vi.fn(), size: 20, exists: true }));
vi.mock("expo-file-system", () => ({ File: class { get size() { return f.size; } get exists() { return f.exists; } bytes() { return f.read(); } } }));
vi.mock("../src/platform/media/materials/albumPicker.ts", () => ({ pickAlbumFile: (...args: unknown[]) => f.pick(...args) }));
import { personalPhotoGallery } from "../src/platform/media/personalPhotoGallery.ts";
beforeEach(() => { f.pick.mockReset(); f.read.mockReset(); f.size=20; f.exists=true;
 f.pick.mockResolvedValue({ uri:"file:///synthetic.jpg", contentType:"image/jpeg", byteLength:20 }); f.read.mockResolvedValue(new Uint8Array(20).fill(8)); });
it("requires consent before opening the album and allows cancellation", async () => {
 await expect(personalPhotoGallery.choose({consentAccepted:false,assertSessionBinding(){}})).rejects.toThrow(); expect(f.pick).not.toHaveBeenCalled();
 f.pick.mockResolvedValue(null); expect(await personalPhotoGallery.choose({consentAccepted:true,assertSessionBinding(){}})).toBeNull(); expect(f.read).not.toHaveBeenCalled();
});
it("computes SHA-256 over exact selected bytes without invoking camera or returning a local path", async () => {
 const selected=await personalPhotoGallery.choose({consentAccepted:true,assertSessionBinding(){}});
 expect(selected?.sha256).toBe(createHash("sha256").update(new Uint8Array(20).fill(8)).digest("hex"));
 expect(f.pick).toHaveBeenCalledWith(true); expect(selected).not.toHaveProperty("uri");
});
it.each([{contentType:"video/mp4",byteLength:20},{contentType:"image/jpeg",byteLength:7000001}])("rejects a non-photo or oversized asset before reading memory", async input => {
 f.pick.mockResolvedValue({...input,uri:"file:///synthetic"}); await expect(personalPhotoGallery.choose({consentAccepted:true,assertSessionBinding(){}})).rejects.toThrow(); expect(f.read).not.toHaveBeenCalled();
});
it("erases bytes when the account changes during native file reading", async () => {
 const bytes=new Uint8Array(20).fill(8); let active=true; f.read.mockImplementation(async()=>{active=false;return bytes;});
 await expect(personalPhotoGallery.choose({consentAccepted:true,assertSessionBinding(){if(!active)throw Error("OWNER_CHANGED");}})).rejects.toThrow(); expect(bytes.every(b=>b===0)).toBe(true);
});
