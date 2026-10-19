declare module 'utif' {
  type IFD=Record<string,any>;
  const UTIF:{decodeImage:(buffer:ArrayBuffer,ifd:IFD,ifds?:IFD[])=>void;toRGBA8:(ifd:IFD)=>Uint8Array};
  export default UTIF;
}
