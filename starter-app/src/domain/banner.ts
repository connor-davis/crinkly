// Public artwork is a bounded, browser-encoded JPEG with no EXIF, comments or embedded thumbnails.
import { z } from "zod";
export const bannerLimit = 160 * 1024;
// Browsers may add colour profiles and camera-style headers on canvas export.
export function stripHeaders(url: string) {
  if (!url.startsWith("data:image/jpeg;base64,")) return "";
  const bytes = atob(url.slice(23));
  let i = 2;
  while (
    bytes.charCodeAt(i) === 255 &&
    bytes.charCodeAt(i + 1) >= 224 &&
    bytes.charCodeAt(i + 1) <= 239
  ) {
    const length = bytes.charCodeAt(i + 2) * 256 + bytes.charCodeAt(i + 3);
    if (!length) return "";
    i += length + 2;
  }
  return url.slice(0, 23) + btoa(bytes.slice(0, 2) + bytes.slice(i));
}
export const bannerImage = z
  .string()
  .max(bannerLimit)
  .refine((value) => {
    if (
      value.length > bannerLimit ||
      !/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(value)
    )
      return false;
    try {
      const bytes = atob(value.slice(23));
      const byte = (i: number) => bytes.charCodeAt(i);
      const word = (i: number) => byte(i) * 256 + byte(i + 1);
      if (word(bytes.length - 2) !== 0xffd9) return false;
      let frame = false;
      for (let i = 2; i + 4 < bytes.length;) {
        if (byte(i) !== 255) return false;
        const type = byte(i + 1),
          length = word(i + 2);
        if (length < 2 || i + 2 + length > bytes.length) return false;
        if (type === 0xda)
          return frame && length >= 8 && i + length + 4 < bytes.length;
        if (type === 0xe0) {
          if (length !== 16 || bytes.slice(i + 4, i + 9) !== "JFIF\0")
            return false;
        } else if (type === 0xc0 || type === 0xc2) {
          const height = word(i + 5),
            width = word(i + 7);
          if (
            frame ||
            length < 11 ||
            height < 1 ||
            width < height * 2 ||
            width > height * 6 ||
            width > 1600 ||
            height > 640
          )
            return false;
          frame = true;
        } else if (![0xdb, 0xc4, 0xdd].includes(type)) return false;
        i += length + 2;
      }
    } catch {
      return false;
    }
    return false;
  }, "Choose a wide, valid tournament banner.");
