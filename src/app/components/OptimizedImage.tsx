import type { ImgHTMLAttributes, SyntheticEvent } from "react";

type OptimizedImageProps = Omit<
  ImgHTMLAttributes<HTMLImageElement>,
  "alt" | "decoding" | "fetchPriority" | "loading"
> & {
  alt: string;
  decoding?: "async" | "auto" | "sync";
  fetchPriority?: "auto" | "high" | "low";
  fallbackSrc?: string;
  loading?: "eager" | "lazy";
  priority?: boolean;
};

export function OptimizedImage({
  alt,
  decoding = "async",
  fallbackSrc,
  fetchPriority,
  loading,
  onError,
  priority = false,
  ...props
}: OptimizedImageProps) {
  const resolvedFetchPriority = fetchPriority ?? (priority ? "high" : undefined);
  const handleError = (event: SyntheticEvent<HTMLImageElement>) => {
    const image = event.currentTarget;
    if (fallbackSrc && image.dataset.fallbackApplied !== "true") {
      image.dataset.fallbackApplied = "true";
      image.src = fallbackSrc;
    }
    onError?.(event);
  };

  return (
    <img
      {...props}
      alt={alt}
      decoding={decoding}
      loading={loading ?? (priority ? "eager" : "lazy")}
      onError={fallbackSrc || onError ? handleError : undefined}
      {...(resolvedFetchPriority ? { fetchpriority: resolvedFetchPriority } : {})}
    />
  );
}
