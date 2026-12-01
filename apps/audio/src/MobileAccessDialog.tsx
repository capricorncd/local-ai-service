import {Select} from '../../../packages/ui/src/Select';
import {useEffect, useRef, useState} from 'react';
import {Copy, RefreshCw, Smartphone} from 'lucide-react';
import {Dialog} from '../../../packages/ui/src/Dialog';

type Access = {urls:string[];local_url:string;token:string};
type QR = {url:string;matrix:boolean[][]};
export function MobileAccessDialog({api,onClose}:{api:(path:string,options?:RequestInit)=>Promise<any>;onClose:()=>void}){
    const [access,setAccess]=useState<Access|null>(null);
    const [address,setAddress]=useState('');
    const [qr,setQR]=useState<QR|null>(null);
    const [busy,setBusy]=useState(false);
    const [error,setError]=useState('');
    const [copied,setCopied]=useState(false);
    const sequence=useRef(0);
    const qrSequence=useRef(0);
    async function load(reset=false){
        const version=++sequence.current;
        setBusy(true);setError('');setQR(null);qrSequence.current++;
        try{
            const result:Access=await api('/v1/music/mobile-access'+(reset?'/reset':''),{method:'POST'});
            if(version!==sequence.current)return;
            setAccess(result);setAddress(result.urls[0]||'');
        }catch(e){if(version===sequence.current)setError(String(e));}finally{if(version===sequence.current)setBusy(false);}
    }
    useEffect(()=>{void load();return()=>{sequence.current++;qrSequence.current++;};},[]);
    useEffect(()=>{
        const version=++qrSequence.current;
        setQR(null);setCopied(false);
        if(!access||!address.trim())return;
        const timer=setTimeout(()=>{
            api('/v1/music/mobile-access/qr',{method:'POST',body:JSON.stringify({url:address.trim()})}).then((result:QR)=>{if(qrSequence.current===version){setQR(result);setError('');}}).catch(e=>{if(qrSequence.current===version)setError(String(e));});
        },250);
        return()=>{clearTimeout(timer);qrSequence.current++;};
    },[access,address]);
    const size=qr?.matrix.length||0;
    return <Dialog title="手机访问" onClose={onClose} footer={<><button className="button light" disabled={busy} onClick={()=>void load(true)}><RefreshCw size={15}/>重置访问链接</button><button className="button light" onClick={onClose}>关闭</button></>}>
        <div className="mobile-access-intro"><Smartphone size={22}/><p>手机与电脑连接同一 Wi-Fi，扫码浏览工作区、播放歌曲、评分和收藏。</p></div>
        {busy&&<p role="status">正在准备访问入口…</p>}
        {access&&<><label>访问地址{access.urls.length>1&&<Select value={access.urls.includes(address)?address:''} onChange={e=>setAddress(e.target.value)}><option value="" disabled>选择网卡地址</option>{access.urls.map(url=><option key={url} value={url}>{url}</option>)}</Select>}<input aria-label="手机访问地址" value={address} placeholder="http://电脑局域网IP:19876/mobile/" onChange={e=>setAddress(e.target.value)}/></label>
        {!access.urls.length&&<p className="muted">未找到局域网地址，请输入电脑的 Wi-Fi / 以太网地址。</p>}
        {qr&&<div className="mobile-access-qr"><svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label="扫码打开手机音乐库" shapeRendering="crispEdges"><rect width={size} height={size} fill="white"/><path fill="black" d={qr.matrix.flatMap((row,y)=>row.flatMap((dark,x)=>dark?[`M${x},${y}h1v1h-1z`]:[])).join('')}/></svg><span className="muted">使用手机相机或浏览器扫码</span><button className="button light" onClick={async()=>{try{await navigator.clipboard.writeText(qr.url);setCopied(true);}catch{setError('复制失败，请使用二维码访问。');}}}><Copy size={15}/>{copied?'已复制':'复制访问链接'}</button></div>}
        <p className="muted">电脑端需保持运行。评分和收藏与电脑端共用；重置后，旧链接及旧播放地址失效。</p><p className="muted">若无法连接，请确认地址为电脑的局域网 IP，并允许 Windows 防火墙的专用网络入站 TCP 端口（默认 19876）。独立启动 API 时使用 --host 0.0.0.0。</p></>}
        {error&&<p className="song-error" role="alert">{error}</p>}
    </Dialog>;
}
