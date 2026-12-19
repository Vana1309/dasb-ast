import sharp from "sharp";
const limit = 3 * 1024 * 1024;
export async function normalizePhoto(file: File) {
  if (!file.size || file.size > limit || !["image/jpeg", "image/png", "image/webp"].includes(file.type))
    return null;
  try {
    const image = sharp(Buffer.from(await file.arrayBuffer()), {
      limitInputPixels: 48_000_000,
      failOn: "warning",
    });
    const metadata = await image.metadata();
    if (file.type !== "image/" + metadata.format || (metadata.pages ?? 1) > 1) return null;
    const jpeg = await image
      .rotate()
      .resize(2200, 2200, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 82 })
      .toBuffer();
    return jpeg.length <= limit ? jpeg : null;
  } catch {
    return null;
  }
}
