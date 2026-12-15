// A picture chosen on this computer as a small data URL for the settings (the emblem, a portrait):
// scaled down to at most `size` pixels on its longer side, PNG for an emblem (it keeps transparency),
// JPEG for a photo; refused when it is still larger than the server takes (300 KB).
const LIMIT = 300_000;

export async function pictureFromFile(file: File, size: number, kind: 'emblem' | 'photo') {
  if (!/^image\/(png|jpeg|webp|gif|bmp)$/.test(file.type)) throw new Error('Şəkil faylı seçin (PNG, JPEG, WebP)');
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error('Şəkil oxunmadı'));
      element.src = url;
    });
    const scale = Math.min(1, size / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
    let data = canvas.toDataURL(kind === 'emblem' ? 'image/png' : 'image/jpeg', 0.88);
    if (data.length > LIMIT) data = canvas.toDataURL('image/webp', 0.82);
    if (data.length > LIMIT) throw new Error('Şəkil çox böyükdür: daha kiçik şəkil seçin');
    return data;
  } finally {
    URL.revokeObjectURL(url);
  }
}
