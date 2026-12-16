import {useEffect,useState} from 'react';

export type JobTiming={
 status:string;created?:number;started_at?:number|null;finished_at?:number|null;estimated?:boolean;
};

export function elapsedLabel(job:JobTiming,now:number){
 const queued=job.status==='queued'||(!job.started_at&&job.status==='cancelled');
 const live=job.status==='queued'||job.status==='running';
 const start=queued?job.created:job.started_at??(live?job.created:undefined);
 const end=live?now:job.finished_at;
 if(start==null||end==null)return '';
 const seconds=Math.max(0,Math.floor(end-start));
 const duration=[Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60]
  .slice(seconds>=3600?0:1).map(n=>String(n).padStart(2,'0')).join(':');
 const label=queued?'排队':live?'已用':'用时';
 return label+(job.estimated?'约 ':' ')+duration;
}

export function JobTime({job}:{job:JobTiming}){
 const [now,setNow]=useState(()=>Date.now()/1000);
 useEffect(()=>{
  if(job.status!=='queued'&&job.status!=='running')return;
  const tick=()=>setNow(Date.now()/1000);
  tick();
  const timer=setInterval(tick,1000);
  return ()=>clearInterval(timer);
 },[job.status]);
 const label=elapsedLabel(job,now);
 return label?<span className="job-time" title={job.estimated?'按历史文件时间估算':job.started_at?'从开始执行计时，不含排队':'等待执行'}>{label}</span>:null;
}
