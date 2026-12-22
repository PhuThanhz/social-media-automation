import { useEffect, useRef } from 'react';
import { CloudUploadOutlined } from '@ant-design/icons';

export interface Crop {
  image: HTMLImageElement;
  name: string;
  zoom: number;
  x: number;
  y: number;
}

export async function readAvatar(file: File): Promise<Crop> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size > 15 * 1024 ** 2)
    throw new Error('Chọn ảnh JPG, PNG hoặc WebP tối đa 15 MB.');
  const image = new Image();
  const url = URL.createObjectURL(file);
  try {
    image.src = url;
    await image.decode();
    if (image.naturalWidth * image.naturalHeight > 40_000_000)
      throw new Error('Ảnh quá lớn. Vui lòng chọn ảnh dưới 40 megapixel.');
    // Keep a bounded, orientation-correct source while adjusting the crop.
    const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
    if (scale < 1) {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
      image.src = canvas.toDataURL('image/png');
      await image.decode();
    }
    return { image, name: file.name, zoom: 1, x: 50, y: 50 };
  } finally { URL.revokeObjectURL(url); }
}

function draw(canvas: HTMLCanvasElement, crop: Crop, size: number) {
  const { image, zoom, x, y } = crop;
  const w = image.naturalWidth, h = image.naturalHeight;
  const side = Math.min(w, h) / zoom;
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, size, size);
  ctx.drawImage(image, (w-side)*x/100, (h-side)*y/100, side, side, 0, 0, size, size);
}

export function jpeg(crop: Crop) {
  const canvas = document.createElement('canvas');
  draw(canvas, crop, 1024);
  return canvas.toDataURL('image/jpeg', 0.9);
}

export function AvatarCrop({ crop, update }: { crop: Crop; update: (value: Crop) => void }) {
  const preview = useRef<HTMLCanvasElement>(null);
  useEffect(() => { if (preview.current) draw(preview.current, crop, 240); }, [crop]);
  return <div className="av-crop">
    <canvas ref={preview} aria-label="Khung avatar" className="rounded-full" style={{width:136,height:136}}/>
    <div className="av-adjust">
      <div className="truncate" title={crop.name}>{crop.name}</div>
      {(['zoom','x','y'] as const).map((key,i) => <label key={key} className="av-range">
        <span className="w-24">{['Thu phóng','Ngang','Dọc'][i]}</span>
        <input className="flex-1 min-w-0" type="range" min={i ? 0 : 1} max={i ? 100 : 4} step={i ? 1 : 0.05}
          value={crop[key]} onChange={e=>update({...crop,[key]:Number(e.target.value)})}/>
      </label>)}
    </div>
  </div>;
}

export function AvatarDrop({ multiple, pick, disabled }: {
  multiple?: boolean; pick: (files: File[]) => void; disabled: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  return <div className={'av-drop' + (multiple ? ' av-multi' : '')}
    onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault(); if (!disabled) pick(Array.from(e.dataTransfer.files));}}>
    <input hidden ref={input} type="file" accept="image/jpeg,image/png,image/webp" multiple={multiple}
      disabled={disabled} onChange={e=>{const list = Array.from(e.target.files || []); e.target.value=''; if(list.length) pick(list);}}/>
    <button type="button" disabled={disabled} onClick={()=>input.current?.click()}>
      <CloudUploadOutlined/>
      <strong>{multiple ? 'Chọn nhiều ảnh' : 'Chọn ảnh từ máy'}</strong>
      {!multiple && <span>hoặc kéo thả, dán bằng Ctrl / ⌘ + V</span>}
    </button>
  </div>;
}
