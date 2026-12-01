import Link from "next/link";
import Image from "next/image";

export function Brand({ href = "/" }: { href?: string }) {
  return (
    <Link className="brand" href={href} aria-label={href === "/" ? "Shiftbook home" : "Shiftbook dashboard"}>
      <Image src="/shiftbook.svg" alt="" width={36} height={36} priority />
      Shiftbook
    </Link>
  );
}
