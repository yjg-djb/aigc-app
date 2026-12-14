import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  launchImageLibraryAsync: vi.fn(),
  getInfoAsync: vi.fn(),
}));

vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("expo-image-picker", () => ({
  launchImageLibraryAsync: mocks.launchImageLibraryAsync,
  UIImagePickerPreferredAssetRepresentationMode: {
    Automatic: "automatic",
    Compatible: "compatible",
    Current: "current",
  },
  VideoExportPreset: { H264_1920x1080: 7 },
}));
vi.mock("expo-file-system/legacy", () => ({ getInfoAsync: mocks.getInfoAsync }));
vi.mock("expo-file-system", () => ({ File: class {} }));
vi.mock("../src/shared/config/mobileRuntime.ts", () => ({
  mobileApiConfiguration: { status: "configured", baseUrl: "https://api.fcztcx.com/app-api" },
}));

import { pickAlbumFile } from "../src/platform/media/materials/albumPicker.ts";

beforeEach(() => {
  mocks.launchImageLibraryAsync.mockReset();
  mocks.getInfoAsync.mockReset();
});

it("requests iOS Compatible representation so HEIC camera photos transcode to JPEG automatically", async () => {
  mocks.launchImageLibraryAsync.mockResolvedValue({
    canceled: false,
    assets: [{ uri: "file:///id-front.jpg", mimeType: "IMAGE/JPG", fileName: "IMG_0001.jpg", type: "image" }],
  });
  mocks.getInfoAsync.mockResolvedValue({ exists: true, isDirectory: false, size: 20480, md5: "a".repeat(32) });

  const file = await pickAlbumFile(true);
  expect(mocks.launchImageLibraryAsync).toHaveBeenCalledWith(expect.objectContaining({
    mediaTypes: ["images"],
    preferredAssetRepresentationMode: "compatible",
  }));
  expect(file).toEqual({
    uri: "file:///id-front.jpg",
    name: "IMG_0001.jpg",
    contentType: "image/jpeg",
    byteLength: 20480,
    md5: "a".repeat(32),
  });
});

it("rejects video or unsupported formats with an image-only message when imagesOnly is true", async () => {
  mocks.launchImageLibraryAsync.mockResolvedValue({
    canceled: false,
    assets: [{ uri: "file:///photo.heic", mimeType: "image/heic", fileName: "IMG_0002.HEIC", type: "image" }],
  });
  mocks.getInfoAsync.mockResolvedValue({ exists: true, isDirectory: false, size: 20480, md5: "b".repeat(32) });

  await expect(pickAlbumFile(true)).rejects.toMatchObject({
    code: "MATERIAL_FORMAT_UNSUPPORTED",
    message: "请选择 JPG、PNG 或 WebP 格式的图片",
  });
});
