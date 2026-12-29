/**
 * Venlabs logo (public/logos/). `full` = brandmark + wordmark lockup for
 * headers; `mark` = brandmark only for icon-sized spots. Theme-aware: the
 * light asset renders in light mode, the dark asset under `.dark`.
 */
export function VenlabsLogo({
  variant = "full",
  className = "h-7 w-auto",
}: {
  variant?: "full" | "mark";
  className?: string;
}) {
  const light =
    variant === "full" ? "/logos/venlabs-logo-light.svg" : "/logos/venlabs-brandmark-light.svg";
  const dark =
    variant === "full" ? "/logos/venlabs-logo-dark.svg" : "/logos/venlabs-brandmark-dark.svg";
  return (
    <>
      <img src={light} alt="Venlabs" className={`${className} dark:hidden`} draggable={false} />
      <img src={dark} alt="" aria-hidden className={`${className} hidden dark:block`} draggable={false} />
    </>
  );
}
