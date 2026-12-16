import {useState} from 'react';
import {Button,Select} from '@local-ai/ui';

const fields={
 人物:{
  年龄:'18岁 20岁 25岁 30岁 35岁 40岁 50岁 60岁 70岁',身高:'150cm 155cm 160cm 165cm 170cm 175cm 180cm 185cm 190cm',
  体型:'纤细 匀称 健美 丰满 高挑',胸部大小:'偏小 适中 丰满',
  脸型:'鹅蛋脸 瓜子脸 圆脸 心形脸 方脸 长脸',妆容:'素颜 清透裸妆 桃花妆 复古红唇妆 烟熏妆 古典妆',
  眼型:'杏眼 桃花眼 丹凤眼 圆眼 下垂眼',嘴唇:'薄唇 自然唇 饱满唇 花瓣唇 微笑唇',
  发型:'长直发 短发 齐肩发 大波浪 高马尾 双马尾 盘发 编发',发色:'黑色 深棕色 亚麻色 银白色 酒红色 淡紫色',
  发饰:'无发饰 发簪 流苏步摇 蝴蝶结 珍珠发夹 花冠',耳环:'无耳饰 银色细圈 珍珠耳钉 细长吊坠 流苏耳环',
  项链:'无项链 银色细链 圆环吊坠 珍珠项链 锁骨链',服装:'汉服 和服 连衣裙 衬衫牛仔裤 西装 运动装 舞台礼服',
  鞋子:'运动鞋 平底鞋 高跟鞋 长靴 短靴 绣花鞋 木屐',表情:'自然微笑 冷静 温柔 坚定 惊喜',姿势:'自然站立 侧身回眸 坐姿 行走 歌唱'
 },
 物品:{
  物品:'香水瓶 茶杯 手提包 手表 麦克风 吉他 纸灯笼 花瓶',材质:'磨砂玻璃 陶瓷 拉丝金属 皮革 木质 丝绸',
  形状:'圆形 方形 椭圆形 圆柱形 流线型',颜色:'象牙白 炭黑 香槟金 银灰 墨绿 靛蓝 朱红',
  质感:'哑光 镜面 半透明 细腻纹理 做旧',摆放:'直立 平放 悬浮 斜靠 成组排列',视角:'正面 侧面 俯视 斜上方45度 微距特写'
 },
 背景:{
  场景:'纯白背景 录音棚 室内舞台 城市街道 日式庭院 古镇水巷 森林 海边 篮球馆',
  季节:'春季 夏季 秋季 冬季',时间:'清晨 正午 黄昏 蓝调时刻 夜晚',天气:'晴天 阴天 小雨 薄雾 飘雪',
  光线:'柔和自然光 侧光 逆光 轮廓光 暖色主光 冷色环境光',色调:'暖色调 冷色调 低饱和度 黑白 复古胶片',
  景深:'浅景深 背景柔化 深景深',氛围:'宁静 梦幻 温馨 神秘 热闹'
 }
};
type Tab=keyof typeof fields;
export function PromptHelper({append}:{append:(text:string)=>void}){
 const [tab,setTab]=useState<Tab>('人物');
 const [values,setValues]=useState<Record<string,string>>({});
 const entries=Object.entries(fields[tab]);
 const text=entries.filter(([key])=>values[key]).map(([key])=>key+'：'+values[key]).join('，');
 return <section className="prompt-helper">
  <h3>提示词助手</h3>
  <div className="prompt-tabs">{(Object.keys(fields) as Tab[]).map(t=>
   <button key={t} aria-pressed={tab===t} onClick={()=>setTab(t)}>{t}</button>)}</div>
  <div className="prompt-actions">
   {text&&<p>{text}</p>}
   <div><Button disabled={!text} onClick={()=>setValues(old=>{
    const next={...old};
    for(const [key] of entries)delete next[key];
    return next;
   })}>重置</Button>
   <Button variant="primary" disabled={!text} onClick={()=>append(tab+'（'+text+'）')}>追加到提示词</Button></div>
  </div>
  {entries.map(([key,options])=><label key={key}>{key}
   <Select value={values[key]||''} onChange={e=>setValues({...values,[key]:e.target.value})}>
    <option value="">不限</option>
    {options.split(' ').map(option=><option key={option}>{option}</option>)}
   </Select>
  </label>)}
 </section>;
}
