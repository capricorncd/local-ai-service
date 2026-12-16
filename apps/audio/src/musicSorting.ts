type Sortable={title?:string;name?:string;created?:number;rating?:number;track_number?:number};
const names=new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'});
export function compareMusicItems(a:Sortable,b:Sortable,order:string){
    const date=(b.created||0)-(a.created||0),name=names.compare(a.title??a.name??'',b.title??b.name??'');
    if(order==='track-asc'||order==='track-desc'){
        const difference=(a.track_number??0)-(b.track_number??0);
        return (order==='track-asc'?difference:-difference)||name||date;
    }
    if(order==='name-asc')return name||date;
    if(order==='name-desc')return -name||date;
    if(order==='rating-high')return (b.rating||0)-(a.rating||0)||date||name;
    if(order==='rating-low')return (a.rating||0)-(b.rating||0)||date||name;
    return (order==='oldest'?-date:date)||name;
}
export const musicSortOptions=[['rating-high','星级：高星在前'],['rating-low','星级：低星在前'],['newest','生成日期：最新在前'],['oldest','生成日期：最早在前'],['name-asc','名称：顺序'],['name-desc','名称：倒序']] as const;

export const songSortOptions=[...musicSortOptions,['track-asc','序号：升序'],['track-desc','序号：降序']] as const;

export const workspaceSortOptions=musicSortOptions.map(([value,label])=>[value,value==='newest'?'更新日期：最新在前':value==='oldest'?'更新日期：最早在前':label] as const);
