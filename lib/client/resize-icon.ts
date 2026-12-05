// Reduce una imagen elegida por el usuario a un logo cuadrado chico (data URL) que entra en el tope del servidor.
export const ICON_FILE_MAX_BYTES = 2 * 1024 * 1024;
const SIZES = [128, 96, 64] as const;
const MAX_CHARS = 19_000;

/** null si el archivo no es una imagen legible o no se pudo achicar lo suficiente. */
export async function imageFileToIconDataUrl(file: File): Promise<string | null> {
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type) || file.size > ICON_FILE_MAX_BYTES) return null;
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(file); } catch { return null; }
  try {
    const side = Math.min(bitmap.width, bitmap.height);
    if (side < 1) return null;
    const sx = (bitmap.width - side) / 2;
    const sy = (bitmap.height - side) / 2;
    for (const size of SIZES) {
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const context = canvas.getContext("2d");
      if (!context) return null;
      context.drawImage(bitmap, sx, sy, side, side, 0, 0, size, size);
      for (const [type, quality] of [["image/webp", 0.85], ["image/png", undefined]] as const) {
        const url = canvas.toDataURL(type, quality);
        if (url.startsWith(`data:${type}`) && url.length <= MAX_CHARS) return url;
      }
    }
    return null;
  } finally { bitmap.close(); }
}
