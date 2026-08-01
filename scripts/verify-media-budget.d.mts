export interface MediaFile{relativePath:string;bytes:number}
export interface MediaBudget{homePosterBytes:number;homePosterTotalBytes:number;publicRasterBytes:number;publicTotalBytes:number;shareVideoBytes:number}
export const DEFAULT_MEDIA_BUDGET:MediaBudget;
export function evaluateMediaBudget(files:MediaFile[],budget?:MediaBudget):{posterTotalBytes:number;publicTotalBytes:number;violations:string[]};
export function inspectMediaBudget(publicRoot?:string):Promise<{posterTotalBytes:number;publicTotalBytes:number;violations:string[]}>;
export function formatMib(bytes:number):string;
