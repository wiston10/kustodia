/** Reduce el logo a 480 px de ancho como PNG, para conservar la transparencia. */
export async function readLogo(file: File): Promise<string> {
  const img = await createImageBitmap(file).catch(() => {
    throw new Error('Ese archivo no es una imagen que se pueda leer. Usa PNG, JPG o WebP.');
  });
  for (const width of [480, 320, 200]) {
    const k = Math.min(1, width / img.width, width / 2 / img.height);
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.width * k));
    c.height = Math.max(1, Math.round(img.height * k));
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    const url = c.toDataURL('image/png');
    if (url.length <= 200_000) return url;
  }
  throw new Error('El logo pesa demasiado. Usa una imagen más sencilla.');
}
