import { IDO_BRAND } from "../brand";
import { OptimizedImage } from "./OptimizedImage";

type BrandImageProps={className?:string};

export function IdoBrandIcon({className}:BrandImageProps){
  return <OptimizedImage priority src={IDO_BRAND.icon} alt={IDO_BRAND.name} width={150} height={150} className={className} draggable={false}/>;
}

export function IdoBrandWordmark({className,surface="light"}:BrandImageProps&{surface?:"dark"|"light"}){
  return <OptimizedImage src={surface==="dark"?IDO_BRAND.wordmarkOnDark:IDO_BRAND.wordmarkOnLight} alt={`${IDO_BRAND.name} · ${IDO_BRAND.sloganZh} · ${IDO_BRAND.sloganEn}`} width={505} height={165} className={className} draggable={false}/>;
}
