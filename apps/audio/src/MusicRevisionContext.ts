import {createContext} from 'react';

export type MusicRevision={catalog:number;covers:number;lyrics:number;models:number;recordings:number};
export const MusicRevisionContext=createContext<MusicRevision|undefined>(undefined);
