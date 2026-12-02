import type {VocalDelivery,VocalPart} from './LyricsPanel';
import type {CSSProperties} from 'react';
import {foreground} from '../../../packages/ui/src/theme';

export type VocalColors = Record<'female' | 'male', string>;
export const DEFAULT_VOCAL_COLORS: VocalColors = {female:'#bf5744', male:'#3876b4'};

export function vocalTone(parts?: readonly VocalPart[]) {
 const male = parts?.includes('male'), female = parts?.includes('female');
 return male === female ? undefined : male ? 'male' : 'female';
}

export function vocalColorStyle(colors: VocalColors = DEFAULT_VOCAL_COLORS): CSSProperties {
 const style: Record<string, string> = {};
 for (const part of ['female','male'] as const) {
  const color = colors[part];
  style['--vocal-' + part] = color;
  style['--vocal-on-' + part] = foreground(color);
 }
 return style as CSSProperties;
}

export const VOCAL_PARTS: ReadonlyArray<readonly [VocalPart, string, string]> = [
 ['male', '男', '男声'],
 ['female', '女', '女声'],
 ['chorus', '合', '合唱'],
];

export const VOCAL_DELIVERIES = {sung:'唱',spoken:'说'} as const satisfies Record<VocalDelivery,string>;
