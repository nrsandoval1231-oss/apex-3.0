export function Logo({
  alt = "Apex Designer Pools",
  className = "w-40 sm:w-44 md:w-48",
}: {
  dark?: boolean;
  alt?: string;
  className?: string;
}) {
  return (
    <span className="inline-flex items-center">
      <img
        src="/media/apex-logo-approved.png"
        alt={alt}
        width="308"
        height="82"
        className={`block h-auto max-w-full ${className}`}
      />
    </span>
  );
}
