import type { ImgHTMLAttributes,SyntheticEvent } from "react";

type OptimizedImageProps = Omit<ImgHTMLAttributes<HTMLImageElement>,"alt"> & {
  alt:string;
  fallbackSrc?:string;
  priority?:boolean;
};

export function OptimizedImage({
  alt,
  decoding="async",
  fallbackSrc,
  loading,
  onError,
  priority=false,
  ...props
}:OptimizedImageProps) {
  const handleError=(event:SyntheticEvent<HTMLImageElement>)=>{
    const image=event.currentTarget;
    if(fallbackSrc&&image.dataset.fallbackApplied!=="true"){
      image.dataset.fallbackApplied="true";
      image.src=fallbackSrc;
    }
    onError?.(event);
  };
  return <img {...props} alt={alt} decoding={decoding} fetchPriority={priority?"high":props.fetchPriority} loading={loading??(priority?"eager":"lazy")} onError={fallbackSrc||onError?handleError:undefined}/>;
}
