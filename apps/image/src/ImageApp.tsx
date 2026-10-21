import {useState} from 'react';
import {ImageEditor} from './ImageEditor';
import {ImageChat} from './ImageChat';
export function ImageApp(){
 const [mode,setMode]=useState<'chat'|'canvas'>(()=>{try{return localStorage.getItem('image-last-page')==='canvas'?'canvas':'chat';}catch{return 'chat';}});
 function navigate(next:'chat'|'canvas'){localStorage.setItem('image-last-page',next);setMode(next);}
 return mode==='chat'?<ImageChat onCanvas={()=>navigate('canvas')}/>:<ImageEditor onChat={()=>navigate('chat')}/>;
}
