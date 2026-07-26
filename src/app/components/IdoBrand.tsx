import { IDO_BRAND } from "../brand";

type BrandImageProps = {
  className?: string;
};

export function IdoBrandIcon({ className }: BrandImageProps) {
  return (
    <img
      src={IDO_BRAND.icon}
      alt={IDO_BRAND.name}
      className={className}
      draggable={false}
    />
  );
}

export function IdoBrandWordmark({
  className,
  surface = "light",
}: BrandImageProps & { surface?: "dark" | "light" }) {
  return (
    <img
      src={surface === "dark" ? IDO_BRAND.wordmarkOnDark : IDO_BRAND.wordmarkOnLight}
      alt={`${IDO_BRAND.name} · ${IDO_BRAND.sloganZh} · ${IDO_BRAND.sloganEn}`}
      className={className}
      draggable={false}
    />
  );
}
