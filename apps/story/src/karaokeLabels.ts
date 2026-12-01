import type {KaraokeLine} from './types';
const parts:Record<string,string>={male:'男声',female:'女声',chorus:'合唱'};
const deliveries:Record<string,string>={sung:'唱',spoken:'说'};
export function vocalPartsLabel(line:KaraokeLine):string{
 return [...new Set(line.vocal_parts||[])].map(value=>parts[value]||value).join('＋')||'声部未标注';
}
export function vocalDeliveryLabel(line:KaraokeLine):string{
 return line.vocal_delivery?(deliveries[line.vocal_delivery]||line.vocal_delivery):'唱说未标注';
}
