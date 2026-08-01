import { IDO_BRAND } from "../brand";
import { OptimizedImage } from "./OptimizedImage";

type BrandImageProps = {
  className?: string;
};

export function IdoBrandIcon({ className }: BrandImageProps) {
  return (
    <OptimizedImage
      priority
      src={IDO_BRAND.icon}
      alt={IDO_BRAND.name}
      width={150}
      height={150}
      className={className}
      draggable={false}
    />
  );
}

export function IdoAuthBrand({ className }: BrandImageProps) {
  return (
    <div
      role="img"
      aria-label={`${IDO_BRAND.name} · ${IDO_BRAND.sloganZh} · ${IDO_BRAND.sloganEn}`}
      className={className}
    >
      <svg viewBox="230 160 794 405" aria-hidden="true" className="h-auto w-full" preserveAspectRatio="xMidYMid meet">
        <defs>
          <filter id="ido-auth-dark-background-knockout" colorInterpolationFilters="sRGB">
            <feColorMatrix
              type="matrix"
              values="1 0 0 0 0
                      0 1 0 0 0
                      0 0 1 0 0
                      0.55 0.55 0.55 0 0"
            />
            <feComponentTransfer>
              <feFuncA type="gamma" amplitude="1.7" exponent="2" offset="-0.03" />
            </feComponentTransfer>
          </filter>
        </defs>
        <image
          href={IDO_BRAND.authLockup}
          width="1254"
          height="1254"
          filter="url(#ido-auth-dark-background-knockout)"
        />
      </svg>
      <div aria-hidden="true" className="-mt-0.5 text-center">
        <p style={{ letterSpacing: "0.56em" }} className="translate-x-[0.28em] text-[19px] font-light text-white/90">{IDO_BRAND.sloganZh}</p>
        <p style={{ letterSpacing: "0.36em" }} className="mt-1.5 translate-x-[0.18em] bg-[linear-gradient(90deg,#8EDCFF_0%,#B5A4FF_50%,#F2A5F6_100%)] bg-clip-text text-[11px] font-medium text-transparent">{IDO_BRAND.sloganEn}</p>
      </div>
    </div>
  );
}

export function IdoBrandWordmark({
  className,
  surface = "light",
}: BrandImageProps & { surface?: "dark" | "light" }) {
  return (
    <OptimizedImage
      src={surface === "dark" ? IDO_BRAND.wordmarkOnDark : IDO_BRAND.wordmarkOnLight}
      alt={`${IDO_BRAND.name} · ${IDO_BRAND.sloganZh} · ${IDO_BRAND.sloganEn}`}
      width={505}
      height={165}
      className={className}
      draggable={false}
    />
  );
}
