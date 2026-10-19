import {dataURL,type Layer} from './project';

export const imageFileTypes='image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp,.psd,.tif,.tiff';
export const openFileTypes=imageFileTypes+',.laimage,.json';
export type ImportedDocument={width:number;height:number;layers:Layer[];warnings:string[]};
export type ImportRequest={format:'psd'|'tiff';name:string;buffer:ArrayBuffer};
export async function readRasterSource(file:File){
  const bytes=new Uint8Array(await file.slice(0,12).arrayBuffer()),text=new TextDecoder('ascii');
  const type=bytes[0]===137&&text.decode(bytes.subarray(1,4))==='PNG'?'image/png':bytes[0]===255&&bytes[1]===216?'image/jpeg':text.decode(bytes.subarray(0,4))==='RIFF'&&text.decode(bytes.subarray(8,12))==='WEBP'?'image/webp':null;
  if(!type)throw Error('图片数据无效，支持 PNG、JPG、WebP、PSD 或 TIFF');
  return dataURL(new Blob([file],{type}));
}
export function documentFormat(file:File){
  const ext=file.name.split('.').at(-1)?.toLowerCase();
  return ext==='psd'?'psd':ext==='tif'||ext==='tiff'?'tiff':null;
}
export async function readImportedDocument(file:File):Promise<ImportedDocument>{
  const format=documentFormat(file);if(!format)throw Error('不支持的文档格式');
  if(file.size>200*1024*1024)throw Error('PSD / TIFF 文件不能超过 200 MB');
  const buffer=await file.arrayBuffer();
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL('./documentImport.worker.ts',import.meta.url),{type:'module'});
    const finish=()=>{clearTimeout(timeout);worker.terminate();};
    const timeout=setTimeout(()=>{finish();reject(Error('文档解析超时，请缩小文件或先在原软件中导出图片'));},90_000);
    worker.onmessage=({data})=>{finish();if(data.error)reject(Error(data.error));else resolve(data.document);};
    worker.onerror=()=>{finish();reject(Error('文档解析失败，请确认文件完整且格式受支持'));};
    worker.postMessage({format,name:file.name,buffer} satisfies ImportRequest,[buffer]);
  });
}
