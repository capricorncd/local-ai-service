import type {VocalDelivery,VocalPart} from './LyricsPanel';

export const VOCAL_PARTS: ReadonlyArray<readonly [VocalPart, string, string]> = [
 ['male', '男', '男声'],
 ['female', '女', '女声'],
 ['chorus', '合', '合唱'],
];

export const VOCAL_DELIVERIES = {sung:'唱',spoken:'说'} as const satisfies Record<VocalDelivery,string>;
