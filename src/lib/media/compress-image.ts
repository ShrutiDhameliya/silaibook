// Browser-only image compression before upload. Re-encoding through a canvas
// also drops EXIF data (including GPS location) from phone photos.

export const MAX_EDGE = 1600;
export const JPEG_QUALITY = 0.82;

// Scales (width, height) so the longer edge is at most `max`. Never upscales.
export function targetSize(width: number, height: number, max = MAX_EDGE): { width: number; height: number } {
  if (width <= 0 || height <= 0) throw new Error("Invalid image size");
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

// Returns a JPEG blob. Throws if the browser cannot decode the file
// (for example HEIC on browsers other than Safari); the caller shows an error.
export async function compressImage(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const { width, height } = targetSize(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas not available");
    ctx.fillStyle = "#ffffff"; // transparent PNGs become white, not black
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY));
    if (!blob) throw new Error("Could not encode the image");
    return blob;
  } finally {
    bitmap.close();
  }
}
